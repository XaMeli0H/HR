/**
 * Enum values stored in the database. Drizzle-free so client components can
 * import them (`@/db/enums`, never `@/db/schema`). Labels live in messages.
 */
export const CANDIDATE_STATUSES = ['active', 'rejected', 'withdrawn'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export const VACANCY_STATUSES = ['open', 'closed'] as const;
export type VacancyStatus = (typeof VACANCY_STATUSES)[number];

export const PLACEMENT_STATUSES = ['agreed', 'working', 'ended', 'cancelled'] as const;
export type PlacementStatus = (typeof PLACEMENT_STATUSES)[number];

export const ACCRUAL_STATUSES = ['accrued', 'received'] as const;
export type AccrualStatus = (typeof ACCRUAL_STATUSES)[number];

/** Who is expected to return an expense to the agency. */
export const REIMBURSABLE_BY = ['none', 'worker', 'employer'] as const;
export type ReimbursableBy = (typeof REIMBURSABLE_BY)[number];

export const REIMBURSEMENT_PAYERS = ['worker', 'employer'] as const;
export type ReimbursementPayer = (typeof REIMBURSEMENT_PAYERS)[number];

export const EXPENSE_CATEGORIES = [
  'flight',
  'visa',
  'permit',
  'housing',
  'medical',
  'documents',
  'translation',
  'transport',
  'food',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const DOCUMENT_TYPES = [
  'passport',
  'visa',
  'work_permit',
  'residence_permit',
  'contract',
  'medical',
  'diploma',
  'criminal_record',
  'insurance',
  'photo',
  'other',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
