/*
 * The numbers of the search (docs/Поиск.md). One place, so that the parts that take adverts
 * in, sort them and clean them up agree with each other.
 */

export const DAY_MS = 86_400_000;

/** An advert is kept, shown and re-read ("check what is collected") for this long. */
export const ITEM_TTL_DAYS = 14;
export const ITEM_TTL_MS = ITEM_TTL_DAYS * DAY_MS;

/** A finding nobody rated is kept this long after its review; a rated one lives as long as its request. */
export const FINDING_TTL_DAYS = 60;
export const FINDING_TTL_MS = FINDING_TTL_DAYS * DAY_MS;

/** An advert with less text than this (in characters, after trimming) says nothing and is dropped. */
export const MIN_TEXT_LENGTH = 20;
/** A longer advert is cut to this many characters: one huge text must not eat the month's limit. */
export const MAX_TEXT_LENGTH = 6000;
/** The most adverts one paste may bring. */
export const MAX_PASTE_ITEMS = 200;

/** The quick screen takes up to this many adverts in one call to the model. */
export const SCREEN_BATCH = 20;
/** The detailed review takes up to this many adverts of one request in one call. */
export const REVIEW_BATCH = 5;
/** The most rated findings shown to the detailed review as examples. */
export const EXAMPLES_MAX = 12;

/** A row taken for sorting is held this long; past it the row is free again. Longer than a call to the model can last. */
export const CLAIM_MS = 5 * 60_000;
/** After this many failed tries a row is marked as an error and waits for a person. */
export const MAX_ATTEMPTS = 3;

/** One call to the model may last this long. */
export const AI_TIMEOUT_MS = 120_000;
/** A portion starts new work only while it has run for less than this. */
export const PORTION_MS = 25_000;

/** The most the model may write in one call (its thinking included), by step: what the reservation is counted from. */
export const SCREEN_MAX_TOKENS = 6000;
export const REVIEW_MAX_TOKENS = 10_000;
export const DRAFT_MAX_TOKENS = 6000;

/** The room is warned when this share of its monthly limit is spent. */
export const LIMIT_WARN_SHARE = 0.8;

/** Limits of what a person may type. */
export const REQUEST_TITLE_MAX = 120;
export const REQUEST_TEXT_MAX = 4000;
export const CONDITION_TEXT_MAX = 300;
/** The most conditions of one request, switched off ones included. */
export const CONDITIONS_MAX = 30;
export const SOURCE_TITLE_MAX = 200;
export const RATING_REASON_MAX = 500;
export const URL_MAX = 2000;

/** Monthly spending limit of a room: whole dollars, between these bounds. */
export const LIMIT_MIN_USD = 1;
export const LIMIT_MAX_USD = 10_000;
