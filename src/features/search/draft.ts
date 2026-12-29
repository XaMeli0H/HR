import { z } from 'zod';
import type { Db } from '@/db';
import { SEARCH_CONDITION_KINDS } from '@/db/enums';
import { AppError } from '@/lib/action';
import { APP_TIME_ZONE, dayOf } from '@/lib/dates';
import { SEARCH_MODEL } from './ai';
import type { AiFailure, SearchAi } from './ai/types';
import { callWithBudget, type BudgetRefusal } from './budget';
import {
  BRIEF_FIELD_MAX,
  CONDITION_TEXT_MAX,
  CONDITIONS_MAX,
  DRAFT_MAX_TOKENS,
  EXTRACT_ITEM_MAX,
  EXTRACT_MAX,
  REQUEST_TITLE_MAX,
} from './const';
import { ANSWER_LANGUAGES } from './prompts';
import { requestSchema } from './requestSchema';
import { cutText, distinctByText } from './text';
import type { SearchBrief, SearchConditionKind } from './types';

/*
 * The draft of a request from the employee's own words. A person reads and corrects it before
 * it is saved, so nothing is written here but what the call cost.
 */

export const draftSchema = requestSchema.pick({ kind: true, text: true, language: true });
export type DraftInput = z.output<typeof draftSchema>;

export type RequestDraft = {
  title: string;
  brief: SearchBrief;
  conditions: { kind: SearchConditionKind; text: string; origin: 'ai' }[];
};

export const DRAFT_RULES = `You turn an employee's own words into a search request. The agency gathers adverts that people post in chats, in groups and on sites, and every advert is checked against the conditions of the request. The employee reads your draft, corrects it and saves it.

The message holds "text", the employee's words; "kind", which is "candidate" when the agency looks for people to give work to and "other" for anything else; "today", the day the text was written; and "answerLanguage", the language to write the draft in, whatever language the text is in.

"title" names the request in a list next to others: what is sought and where, in a few words.

"looking" says in one sentence what a suitable advert is about.

"author" says whose adverts are wanted, because both sides of a deal use the same words: "driver, Germany" can be a person looking for work or a firm looking for drivers. For a "candidate" request these are people who look for work, for themselves or for somebody close to them. For a home or a thing these are the ones who let it, sell it or give it away, unless the text asks for the other side.

"geography" is the place where the work, the home or the thing is, with the surroundings when the text speaks of them. "languages" are the languages such adverts are likely to be written in. Leave either one empty when the text gives no ground for it; the language the text itself is written in is no ground.

"conditions" are what every advert is checked against. The check answers each condition with yes, no or unknown, it has to point at words of the advert that prove the answer, and the verdict on the advert is made of these answers alone. So:
- One condition holds one claim and is clear without the others.
- Alternatives stay together in one condition, "Works as a welder or an electrician", because an advert has to meet every "must".
- It is worded so that an advert can confirm it in its own words: "Has a driving licence of category B" rather than "A responsible driver".
- A day counted from today, "this Saturday" or "next week", is written as a date, here and in "title" and "looking", because the request is read for weeks.
- What is sought, together with the side that posts it, is a condition as well, and it comes first: "A person is looking for work as a welder", "A sofa is offered". A "candidate" text that names demands but no trade does say it: "A person is looking for work". When the text does not say what is sought, leave "conditions" empty.

The kinds of conditions:
- "must": without it the advert is of no use. What the employee plainly asks for is a "must", unless even the adverts that meet it seldom say so, because an advert that is silent about a "must" is never a full match. Such a demand is an "exclude" when the adverts that fail it do say so, and a "plus" when they do not. A demand that no advert could confirm goes to "looking" only.
- "exclude": with it the advert is of no use. Word it as the thing that is not wanted: "no agencies" becomes "The advert is from an agency", because adverts say what they are and seldom what they are not. The same goes for who posts the advert: "only from the owner" becomes "The advert is from an agent", and for what has to be allowed: "we have a cat" becomes "Pets are not allowed".
- "plus": welcome, but the advert is of use without it. The employee says "better", "preferably", "ideally".
- "minus": unwelcome, but the advert is of use with it. Word it like an "exclude": "preferably no agents" becomes "The advert is from an agent".

Keep to what the text says or plainly means. A demand of your own would turn good adverts away, and nobody would notice.

The text can also be the description of a vacancy. Then the demands on the worker become conditions. What the employer offers, such as pay, housing and hours, stays out of them: it describes the job, and the worker can only be asked about it later.

The place of the job is a demand on the worker as well, in any "candidate" text. People who look for work abroad name a country and seldom a town, so for work abroad the "must" names the country, "Is ready to work in Germany", and the town, when the text has one, is a "plus" of its own: "Is ready to work in Stuttgart".

"extract" names the details to show next to a found advert, one or two words each: price, district and number of rooms for a flat; trade, experience and papers for a person. Contacts are always shown, so they are not listed here.

Three texts with the conditions drawn from them, for illustration:
- "Welders for Germany, MIG/MAG, EU papers, two years or more would be better, no agencies": must "A person is looking for work as a welder"; must "Can weld MIG/MAG"; must "Has the right to work in the EU"; must "Is ready to work in Germany"; plus "Has at least two years of experience"; exclude "The advert is from an agency".
- "House or flat near Schönefeld up to 1200, not through an agent, a garden would be nice": must "A house or a flat is offered for rent"; must "The home is in Schönefeld or close to it"; must "The rent is at most 1200 euros a month"; exclude "The advert is from an estate agent"; plus "There is a garden".
- "Free sofa in Berlin": must "A sofa is offered"; must "The sofa costs nothing"; must "The sofa is in Berlin".`;

/** No bounds here: the answer is checked by this schema as a whole, and one long field would spoil all of it. */
const draftAnswerSchema = z.object({
  title: z.string(),
  looking: z.string(),
  author: z.string(),
  geography: z.string(),
  languages: z.string(),
  conditions: z.array(z.object({ kind: z.enum(SEARCH_CONDITION_KINDS), text: z.string() })),
  extract: z.array(z.string()),
});

type DraftAnswer = z.output<typeof draftAnswerSchema>;


/** A full record, so that a new reason cannot pass unnoticed. */
const FAILURES: Record<BudgetRefusal['reason'] | AiFailure, string> = {
  noKey: 'search.errors.noKey',
  disabled: 'search.errors.disabled',
  limit: 'search.errors.limitReached',
  auth: 'search.errors.aiAccount',
  spendLimit: 'search.errors.aiAccount',
  overloaded: 'search.errors.aiBusy',
  rateLimited: 'search.errors.aiBusy',
  refusal: 'search.errors.draftFailed',
  cutOff: 'search.errors.draftFailed',
  badOutput: 'search.errors.draftFailed',
  network: 'search.errors.aiFailed',
  refused: 'search.errors.aiRefused',
  failed: 'search.errors.aiFailed',
  unknownModel: 'search.errors.aiFailed',
};

const WEEKDAY = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: APP_TIME_ZONE });

/** The day with its weekday, so that the model does not have to work it out. */
const todayOf = (now: number) => `${WEEKDAY.format(now)}, ${dayOf(now)}`;

const fit = (text: string, max: number) => cutText(text.trim(), max);

/** The answer brought within what the form of a request accepts. */
function toDraft(answer: DraftAnswer, text: string): RequestDraft {
  const looking = fit(answer.looking, BRIEF_FIELD_MAX);
  const title = fit(answer.title, REQUEST_TITLE_MAX) || fit(looking, REQUEST_TITLE_MAX) || fit(text, REQUEST_TITLE_MAX);
  // The form refuses a draft without a name.
  if (!title) throw new AppError('search.errors.draftFailed');

  const worded = answer.conditions.map((c) => ({ kind: c.kind, text: fit(c.text, CONDITION_TEXT_MAX), origin: 'ai' as const }));
  // Sorted by kind first: of two worded the same the stricter stays, and the cut to the most
  // allowed takes the less strict ones.
  worded.sort((x, y) => SEARCH_CONDITION_KINDS.indexOf(x.kind) - SEARCH_CONDITION_KINDS.indexOf(y.kind));
  const conditions = distinctByText(worded, (c) => c.text).slice(0, CONDITIONS_MAX);
  if (!conditions.some((c) => c.kind === 'must')) throw new AppError('search.errors.draftFailed');

  const extract = distinctByText(
    answer.extract.map((item) => fit(item, EXTRACT_ITEM_MAX)),
    (item) => item,
  ).slice(0, EXTRACT_MAX);

  return {
    title,
    brief: {
      looking: looking || title,
      author: fit(answer.author, BRIEF_FIELD_MAX),
      geography: fit(answer.geography, BRIEF_FIELD_MAX),
      languages: fit(answer.languages, BRIEF_FIELD_MAX),
      extract,
    },
    conditions,
  };
}

/** Asks the model to turn the employee's words into a request. Saves nothing but the cost. */
export async function draftRequest(db: Db, ai: SearchAi, input: DraftInput, now: number): Promise<RequestDraft> {
  const { kind, text, language } = input;
  // Asked once: the person is waiting at the screen and will press again themselves.
  const result = await callWithBudget(db, ai, {
    step: 'parse',
    requestId: null,
    now,
    call: {
      model: SEARCH_MODEL,
      effort: 'medium',
      system: [DRAFT_RULES],
      user: JSON.stringify({ kind, answerLanguage: ANSWER_LANGUAGES[language], today: todayOf(now), text }),
      schema: draftAnswerSchema,
      maxTokens: DRAFT_MAX_TOKENS,
    },
  });
  if (!result.ok) throw new AppError(FAILURES[result.reason]);
  return toDraft(result.data, text);
}
