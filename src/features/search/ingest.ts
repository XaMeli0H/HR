import { randomUUID } from 'node:crypto';
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import type { SearchSourceKind } from '@/db/enums';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { AppError } from '@/lib/action';
import { AUTHOR_NAME_MAX, ITEM_TTL_MS, MAX_PASTE_ITEMS, MAX_TEXT_LENGTH, MIN_TEXT_LENGTH, URL_MAX } from './const';
import { countForSource } from './counters';
import { captionLinks, fingerprint, LINE_BREAK } from './fingerprint';
import type { PasteInput } from './pasteSchema';
import { foldText } from './text';
import { utcDay } from './time';
import type { SearchItem } from './types';

/*
 * The one door adverts come in through, whatever the source. No model here: junk is thrown
 * away, repeats are tied to the first advert, the new ones are queued for the screen.
 */

const IMMEDIATE = { behavior: 'immediate' } as const;
/*
 * A cloud database gives a write transaction a few seconds, and every trip to it goes over the
 * network: a batch is read and stored in as few statements as it takes, and what needs no database
 * is done before it.
 */
/** How many ids or fingerprints go into one statement. */
const QUERY_CHUNK = 500;
/** How many adverts, with their texts, go into one insert. */
const INSERT_CHUNK = 50;

export type IngestPlace = {
  kind: SearchSourceKind;
  /** the place's own id on its platform */
  externalId: string;
  title: string;
  /** undefined leaves the stored link as it is */
  url?: string | null;
};

export type IngestItem = {
  /** the advert's own id in its source */
  externalId: string;
  text: string;
  authorName?: string | null;
  authorKey?: string | null;
  url?: string | null;
  postedAt?: number | null;
};

export type IngestResult = {
  sourceId: number;
  /** how many items were handed in */
  received: number;
  /** new adverts put in the queue */
  added: number;
  repeats: number;
  /** empty, too short or too old */
  dropped: number;
  /** of the added ones: the same text had already come from somebody else */
  similar: number;
  /** of the added ones: cut to MAX_TEXT_LENGTH */
  cut: number;
  /** already taken in earlier (same source and externalId): skipped silently */
  known: number;
};

/** An advert that later ones may turn out to repeat: stored earlier, or a new one of this batch. */
type First = {
  /** null until it is stored */
  id: number | null;
  row: Pick<SearchItem, 'sourceId' | 'authorKey' | 'contactsHash' | 'similar' | 'screenState' | 'seenBy' | 'expiresAt'>;
  /** the pages a mere caption leads to; empty for a full text */
  links: Set<string>;
};

/** An advert of the batch, ready to be stored as a new one. */
type Advert = First & { row: typeof searchItems.$inferInsert; cut: boolean };

/** The same before the transaction: the id of its source is not known yet. */
type Prepared = Pick<Advert, 'links' | 'cut'> & { row: Omit<Advert['row'], 'sourceId'> };

type Reader = Pick<Db, 'select'>;

function chunks<T>(list: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let from = 0; from < list.length; from += size) parts.push(list.slice(from, from + size));
  return parts;
}

/*
 * Characters nobody sees. Commands to the model are hidden in them, and with them a text does not
 * match the quotes made from it. The joiners inside emoji (U+200C, U+200D) are left alone.
 */
const INVISIBLE = /[\u00AD\u200B\u2060\uFEFF\u{E0000}-\u{E0FFF}]/gu;

/** A link a source gave is shown to people as it is, so anything but a web link is left out. */
function cleanUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim() ?? '';
  return /^https?:\/\//i.test(trimmed) && trimmed.length <= URL_MAX ? trimmed : null;
}

/** Cuts to the limit without leaving half of a surrogate pair at the end. */
function cutText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** Cleans an advert and takes its fingerprints; null when it is empty, too short or too old. */
function prepare(item: IngestItem, roomId: number, now: number): Prepared | null {
  const full = item.text.replace(INVISIBLE, '').trim();
  const postedAt = item.postedAt ?? null;
  if (full.length < MIN_TEXT_LENGTH || (postedAt !== null && postedAt < now - ITEM_TTL_MS)) return null;
  const text = cutText(full, MAX_TEXT_LENGTH);
  const { textHash, contactsHash, captionLinks: links } = fingerprint(text);
  return {
    links: new Set(links),
    cut: text.length < full.length,
    row: {
      roomId,
      externalId: item.externalId,
      authorName: cutText(item.authorName?.trim() ?? '', AUTHOR_NAME_MAX) || null,
      authorKey: item.authorKey?.trim() || null,
      text,
      folded: foldText(text),
      url: cleanUrl(item.url),
      postedAt,
      receivedAt: now,
      textHash,
      contactsHash,
      similar: false,
      screenState: 'waiting',
      seenBy: [],
      expiresAt: now + ITEM_TTL_MS,
    },
  };
}

/** Of two adverts with the same words: is the later one a repeat, not somebody else's advert? */
function isRepeat({ row, links }: Advert, first: First): boolean {
  // One writer puts one caption over many offers: what is offered is on the page behind the link.
  const otherPages = links.size > 0 && first.links.size > 0 && links.isDisjointFrom(first.links);
  return (
    (row.authorKey !== null && row.authorKey === first.row.authorKey && !otherPages) ||
    (row.contactsHash !== null && row.contactsHash === first.row.contactsHash) ||
    // Nothing tells the writers apart: within one source the same text is the same advert.
    (row.authorKey === null && row.contactsHash === null && row.sourceId === first.row.sourceId)
  );
}

/** The stored adverts a new one may repeat, oldest first, under each of the given fingerprints of the words. */
async function readFirsts(tx: Reader, roomId: number, hashes: string[], now: number): Promise<Map<string, First[]>> {
  const firsts = new Map<string, First[]>(hashes.map((hash) => [hash, []]));
  // An advert whose time is up still counts while a finding made from it is kept: without that the
  // same text would come in as new and be shown a second time.
  const keptByFinding = exists(
    tx
      .select({ id: searchMatches.id })
      .from(searchMatches)
      .where(
        and(
          eq(searchMatches.roomId, roomId),
          eq(searchMatches.itemId, searchItems.id),
          or(isNull(searchMatches.expiresAt), gt(searchMatches.expiresAt, now)),
        ),
      ),
  );
  for (const part of chunks([...firsts.keys()], QUERY_CHUNK)) {
    const rows = await tx
      .select({
        id: searchItems.id,
        text: searchItems.text,
        textHash: searchItems.textHash,
        sourceId: searchItems.sourceId,
        authorKey: searchItems.authorKey,
        contactsHash: searchItems.contactsHash,
        similar: searchItems.similar,
        screenState: searchItems.screenState,
        seenBy: searchItems.seenBy,
        expiresAt: searchItems.expiresAt,
      })
      .from(searchItems)
      .where(
        and(
          eq(searchItems.roomId, roomId),
          inArray(searchItems.textHash, part),
          // The plus keeps SQLite off the index of this column: without statistics it takes that one and
          // goes through the first adverts of all rooms. The right one is searchItems_text.
          sql`+${searchItems.sameAsId} is null`,
          isNotNull(searchItems.text),
          or(gt(searchItems.expiresAt, now), keptByFinding),
        ),
      )
      .orderBy(asc(searchItems.id));
    for (const { id, text, ...row } of rows) {
      firsts.get(row.textHash)!.push({ id, row, links: new Set(captionLinks(text ?? '')) });
    }
  }
  return firsts;
}

export async function ingest(db: Db, place: IngestPlace, items: readonly IngestItem[], now: number): Promise<IngestResult> {
  const roomId = db.roomId;
  const prepared = items.map((item) => ({ externalId: item.externalId, advert: prepare(item, roomId, now) }));
  return db.transaction(async (tx) => {
    const url = place.url === undefined ? undefined : cleanUrl(place.url);
    const [{ sourceId }] = await tx
      .insert(searchSources)
      .values({ roomId, kind: place.kind, externalId: place.externalId, title: place.title, url, createdAt: now })
      // drizzle leaves an undefined value out of `set`: the stored link stays
      .onConflictDoUpdate({
        target: [searchSources.roomId, searchSources.kind, searchSources.externalId],
        set: { title: place.title, url },
      })
      .returning({ sourceId: searchSources.id });

    const active = await tx
      .select({ id: searchRequests.id })
      .from(searchRequests)
      .where(and(eq(searchRequests.roomId, roomId), eq(searchRequests.state, 'active')));
    const activeIds = active.map((request) => request.id);

    const known = new Set<string>();
    for (const part of chunks(items, QUERY_CHUNK)) {
      const ids = part.map((item) => item.externalId);
      const rows = await tx
        .select({ externalId: searchItems.externalId })
        .from(searchItems)
        .where(
          and(
            // The plus keeps SQLite off the indexes that begin with this column: without statistics it
            // goes through the whole room by one of them. The right one is searchItems_external.
            sql`+${searchItems.roomId} = ${roomId}`,
            eq(searchItems.sourceId, sourceId),
            inArray(searchItems.externalId, ids),
          ),
        );
      for (const row of rows) known.add(row.externalId);
    }

    const result: IngestResult = {
      sourceId,
      received: items.length,
      added: 0,
      repeats: 0,
      dropped: 0,
      similar: 0,
      cut: 0,
      known: 0,
    };

    const adverts: Advert[] = [];
    for (const { externalId, advert } of prepared) {
      if (known.has(externalId)) {
        result.known++;
      } else if (advert === null) {
        result.dropped++;
      } else {
        known.add(externalId);
        adverts.push({ ...advert, id: null, row: { ...advert.row, sourceId } });
      }
    }

    const firsts = await readFirsts(tx, roomId, adverts.map(({ row }) => row.textHash), now);
    // Decided in memory; what is stored already is changed by the ids gathered here.
    const added: Advert[] = [];
    const repeats: { advert: Advert; first: First }[] = [];
    const nowSimilar: number[] = [];
    const prolonged: number[] = [];
    const backToScreen: number[] = [];
    for (const advert of adverts) {
      const sameText = firsts.get(advert.row.textHash)!;
      const first = sameText.find((one) => isRepeat(advert, one));
      if (first) {
        repeats.push({ advert, first });
        // Past its time an advert is shown to no request, and this one is on offer again.
        if (first.id !== null && first.row.expiresAt <= now) {
          first.row.expiresAt = advert.row.expiresAt;
          prolonged.push(first.id);
        }
        // A request made after the first one was screened gets to see it now that it came again.
        const unseen = activeIds.some((id) => !first.row.seenBy.includes(id));
        if (first.id !== null && first.row.screenState === 'done' && unseen) {
          first.row.screenState = 'waiting';
          backToScreen.push(first.id);
        }
        continue;
      }
      if (sameText.length > 0) {
        result.similar++;
        advert.row.similar = true;
        for (const one of sameText) {
          if (one.id !== null && !one.row.similar) nowSimilar.push(one.id);
          one.row.similar = true;
        }
      }
      sameText.push(advert);
      added.push(advert);
      if (advert.cut) result.cut++;
    }
    result.added = added.length;
    result.repeats = repeats.length;

    for (const part of chunks(added, INSERT_CHUNK)) {
      const stored = await tx
        .insert(searchItems)
        .values(part.map(({ row }) => row))
        .returning({ id: searchItems.id, externalId: searchItems.externalId });
      // SQLite promises no order of the returned rows.
      const ids = new Map(stored.map((row) => [row.externalId, row.id]));
      for (const advert of part) advert.id = ids.get(advert.row.externalId)!;
    }
    // After the new ones: by now every first one has its id.
    for (const part of chunks(repeats, INSERT_CHUNK)) {
      await tx.insert(searchItems).values(
        part.map(({ advert, first }) => ({
          ...advert.row,
          text: null,
          folded: null,
          sameAsId: first.id,
          screenState: 'done' as const,
        })),
      );
    }

    const change = async (ids: number[], set: Partial<SearchItem>) => {
      for (const part of chunks(ids, QUERY_CHUNK)) {
        await tx
          .update(searchItems)
          .set(set)
          .where(and(eq(searchItems.roomId, roomId), inArray(searchItems.id, part)));
      }
    };
    await change(nowSimilar, { similar: true });
    await change(prolonged, { expiresAt: now + ITEM_TTL_MS });
    await change(backToScreen, { screenState: 'waiting', attempts: 0, claimToken: null, claimUntil: null });

    const { dropped } = result;
    await countForSource(tx, roomId, utcDay(now), sourceId, {
      received: added.length + repeats.length + dropped,
      repeats: repeats.length,
      dropped,
    });
    return result;
  }, IMMEDIATE);
}

/** A line of nothing but three or more hyphens. A phone turns two typed ones into «—», so that counts for two. */
function isSeparator(line: string): boolean {
  return /^[-–]{3,}$/.test(line.replace(/\s+/g, '').replaceAll('—', '--'));
}

/** Splits pasted text into adverts at the separator lines. */
export function splitPasted(text: string): string[] {
  const parts: string[][] = [[]];
  for (const line of text.split(LINE_BREAK)) {
    if (isSeparator(line)) parts.push([]);
    else parts[parts.length - 1].push(line);
  }
  return parts.map((lines) => lines.join('\n').trim()).filter((part) => part !== '');
}

export async function ingestPasted(db: Db, input: PasteInput, now: number): Promise<IngestResult> {
  const parts = splitPasted(input.text);
  if (parts.length === 0) throw new AppError('search.errors.pasteEmpty', 'text');
  if (parts.length > MAX_PASTE_ITEMS) throw new AppError('search.errors.tooManyItems', 'text');

  const title = input.sourceTitle?.trim() ?? '';
  const authorName = input.authorName?.trim() || null;
  // Several adverts under one name are a copied chat, and the name is the chat's: it tells no writer.
  const authorKey = authorName !== null && parts.length === 1 ? `manual:${foldText(authorName)}` : null;
  return ingest(
    db,
    { kind: 'manual', externalId: foldText(title) || '-', title, url: input.sourceUrl || undefined },
    parts.map((text) => ({ externalId: randomUUID(), text, authorName, authorKey })),
    now,
  );
}
