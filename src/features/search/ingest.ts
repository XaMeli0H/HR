import { randomUUID } from 'node:crypto';
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import type { SearchSourceKind } from '@/db/enums';
import { searchItems, searchMatches, searchRequests, searchSources } from '@/db/schema';
import { AppError } from '@/lib/action';
import { AUTHOR_NAME_MAX, ITEM_TTL_MS, MAX_PASTE_ITEMS, MAX_TEXT_LENGTH, MIN_TEXT_LENGTH, URL_MAX } from './const';
import { countForSource } from './counters';
import { fingerprint } from './fingerprint';
import { splitPasted } from './paste';
import type { PasteInput } from './pasteSchema';
import { cutText, foldText, tidyText, visibleText, writtenLength } from './text';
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
/** The id of the one source all unnamed pastes share. */
const UNNAMED_PASTE = '-';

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
  /** stored adverts put back in the queue, each counted once: some active request has not seen them yet */
  rescreened: number;
  /** empty, too short or too old */
  dropped: number;
  /** of the added ones: the same words were here already, but isRepeat takes them for another advert */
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
};

/** An advert of the batch, ready to be stored as a new one. */
type Advert = First & { row: typeof searchItems.$inferInsert; cut: boolean };

/** The same before the transaction: the id of its source is not known yet. */
type Prepared = Pick<Advert, 'cut'> & { row: Omit<Advert['row'], 'sourceId'> };

type Reader = Pick<Db, 'select'>;

function chunks<T>(list: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let from = 0; from < list.length; from += size) parts.push(list.slice(from, from + size));
  return parts;
}

/** A link a source gave is shown to people as it is, so anything but a web link is left out. */
function cleanUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim() ?? '';
  return /^https?:\/\//i.test(trimmed) && trimmed.length <= URL_MAX ? trimmed : null;
}

/** Cleans an advert and takes its fingerprints; null when it is empty, too short or too old. */
function prepare(item: IngestItem, roomId: number, now: number): Prepared | null {
  const full = tidyText(visibleText(item.text)).trim();
  // Cut first, then measured: nothing is left of one sign longer than the limit, a letter under thousands of accents.
  const text = cutText(full, MAX_TEXT_LENGTH);
  const postedAt = item.postedAt ?? null;
  if (writtenLength(text) < MIN_TEXT_LENGTH || (postedAt !== null && postedAt < now - ITEM_TTL_MS)) return null;
  const { textHash, contactsHash } = fingerprint(text);
  return {
    cut: text.length < full.length,
    row: {
      roomId,
      externalId: item.externalId,
      authorName: cutText(visibleText(item.authorName ?? '').trim(), AUTHOR_NAME_MAX) || null,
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
function isRepeat({ row }: Advert, { row: first }: First): boolean {
  // One name may be a whole channel's or two people's: with another contact it is another advert. So it is with a
  // contact the first one lacks: a repeat is kept without its text, and the contact would be lost.
  if (row.contactsHash !== null) return row.contactsHash === first.contactsHash;
  if (row.authorKey !== null && row.authorKey === first.authorKey) return true;
  // Within one source the same text is the same advert when nothing tells the writers apart, or when the first
  // came without the name known now.
  const firstUnknown = first.authorKey === null && first.contactsHash === null;
  return row.sourceId === first.sourceId && (row.authorKey === null || firstUnknown);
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
    for (const { id, ...row } of rows) firsts.get(row.textHash)!.push({ id, row });
  }
  return firsts;
}

export async function ingest(
  db: Db,
  place: IngestPlace,
  items: readonly IngestItem[],
  now: number,
): Promise<IngestResult> {
  const roomId = db.roomId;
  const prepared = items.map((item) => ({ externalId: item.externalId, advert: prepare(item, roomId, now) }));
  // It goes to the model along with the advert.
  const title = visibleText(place.title).trim();
  return db.transaction(async (tx) => {
    const url = place.url === undefined ? undefined : cleanUrl(place.url);
    const [{ sourceId }] = await tx
      .insert(searchSources)
      .values({ roomId, kind: place.kind, externalId: place.externalId, title, url, createdAt: now })
      // drizzle leaves an undefined value out of `set`: the stored link stays
      .onConflictDoUpdate({
        target: [searchSources.roomId, searchSources.kind, searchSources.externalId],
        set: { title, url },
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
      rescreened: 0,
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
    result.rescreened = backToScreen.length;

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

export async function ingestPasted(db: Db, input: PasteInput, now: number): Promise<IngestResult> {
  const parts = splitPasted(input.text);
  if (parts.length === 0) throw new AppError('search.errors.pasteEmpty', 'text');
  if (parts.length > MAX_PASTE_ITEMS) throw new AppError('search.errors.tooManyItems', 'text');

  const title = visibleText(input.sourceTitle ?? '').trim();
  const writer = visibleText(input.authorName ?? '').trim();
  // A dash alone is how people fill a field they have nothing for: it names neither a writer nor a source.
  const authorName = writer && foldText(writer) !== UNNAMED_PASTE ? writer : null;
  // Several adverts under one name of the field are a copied chat, and the name is the chat's: it tells no writer.
  const fieldKey = authorName !== null && parts.length === 1 ? `manual:${foldText(authorName)}` : null;
  // The dash also folds to the id of the shared source.
  const folded = foldText(title);
  const name = folded === UNNAMED_PASTE ? '' : folded;
  const link = input.sourceUrl || undefined;
  // All unnamed pastes share one source, so a link of theirs stays with the adverts themselves.
  return ingest(
    db,
    { kind: 'manual', externalId: name || UNNAMED_PASTE, title: name ? title : '', url: name ? link : undefined },
    parts.map(({ text, author }) => ({
      externalId: randomUUID(),
      text,
      authorName: author ?? authorName,
      authorKey: author === null ? fieldKey : `manual:${foldText(author)}`,
      url: name ? undefined : link,
    })),
    now,
  );
}
