import type {
  searchConditions,
  searchItems,
  searchMatches,
  searchRequests,
  searchSources,
  searchUsage,
} from '@/db/schema';

/* The rows of the search, by the names the services use. */

export type SearchRequest = typeof searchRequests.$inferSelect;
export type SearchCondition = typeof searchConditions.$inferSelect;
export type SearchSource = typeof searchSources.$inferSelect;
export type SearchItem = typeof searchItems.$inferSelect;
export type SearchMatch = typeof searchMatches.$inferSelect;
export type SearchUsageRow = typeof searchUsage.$inferSelect;

export type { SearchAnswer, SearchBrief, SearchContact, SearchFact } from '@/db/schema';
export type {
  SearchAnswerValue,
  SearchConditionKind,
  SearchConditionOrigin,
  SearchConditionState,
  SearchContactType,
  SearchMatchReason,
  SearchQueueState,
  SearchRating,
  SearchRequestKind,
  SearchRequestState,
  SearchSourceKind,
  SearchUsageState,
  SearchUsageStep,
  SearchVerdict,
} from '@/db/enums';
