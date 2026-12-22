/**
 * Enum values stored in the database. Drizzle-free so client components can
 * import them (`@/db/enums`, never `@/db/schema`). Labels live in messages.
 */
/**
 * `active` = the agency works with the person now. The other three are
 * inactive: `rejected` / `withdrawn` (did not work out) and `archived`
 * (cooperation finished normally). Inactive people stay fully viewable but are
 * hidden by default from every per-person list, board, picker and reminder.
 */
export const CANDIDATE_STATUSES = ['active', 'archived', 'rejected', 'withdrawn'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

/** Why a candidate was rejected; stored with the `rejected` status. */
export const REJECTION_REASONS = [
  'employer_declined',
  'candidate_declined',
  'failed_interview',
  'no_documents',
  'no_contact',
  'other',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

/** Status choice of the candidates list: one status or `all`; the list defaults to `active`. */
export const CANDIDATE_STATUS_FILTERS = [...CANDIDATE_STATUSES, 'all'] as const;
export type CandidateStatusFilter = (typeof CANDIDATE_STATUS_FILTERS)[number];

/**
 * `new`, `in_progress` and `paused` are active: the search goes on (or will resume) and
 * placements may be made; `closed` (filled) and `cancelled` (the client gave up) are final.
 */
export const VACANCY_STATUSES = ['new', 'in_progress', 'paused', 'closed', 'cancelled'] as const;
export type VacancyStatus = (typeof VACANCY_STATUSES)[number];
export const ACTIVE_VACANCY_STATUSES = ['new', 'in_progress', 'paused'] as const satisfies readonly VacancyStatus[];
export function isVacancyActive(status: VacancyStatus): boolean {
  return (ACTIVE_VACANCY_STATUSES as readonly VacancyStatus[]).includes(status);
}

export const EMPLOYMENT_TYPES = ['full', 'part', 'shift'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** Whether the salary of a vacancy is stated after (net) or before (gross, "BRUT") taxes. */
export const SALARY_BASES = ['net', 'gross'] as const;
export type SalaryBasis = (typeof SALARY_BASES)[number];

/** Where a candidate stands in the selection for one vacancy, in the usual order. */
export const VACANCY_CANDIDATE_STAGES = [
  'proposed',
  'sent_to_client',
  'interview',
  'approved',
  'hired',
  'rejected',
  'withdrawn',
] as const;
export type VacancyCandidateStage = (typeof VACANCY_CANDIDATE_STAGES)[number];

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
  'cv',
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

/** Housing: who owns the property. */
export const HOUSING_OWNERSHIPS = ['own', 'lease_whole', 'lease_rooms'] as const;
export type HousingOwnership = (typeof HOUSING_OWNERSHIPS)[number];

/** Housing: who may live in a room. */
export const HOUSING_UNIT_KINDS = ['male', 'female', 'mixed', 'family'] as const;
export type HousingUnitKind = (typeof HOUSING_UNIT_KINDS)[number];

export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export const HOUSING_LEASE_STATUSES = ['active', 'ended', 'terminated'] as const;
export type HousingLeaseStatus = (typeof HOUSING_LEASE_STATUSES)[number];

export const HOUSING_COST_CATEGORIES = ['utilities', 'repair', 'depreciation', 'other'] as const;
export type HousingCostCategory = (typeof HOUSING_COST_CATEGORIES)[number];

/** Where a stay's planned check-out came from; only `manual` is never overwritten automatically. */
export const HOUSING_CHECKOUT_SOURCES = ['manual', 'placement_end', 'permit_expiry'] as const;
export type HousingCheckoutSource = (typeof HOUSING_CHECKOUT_SOURCES)[number];

export const HOUSING_CHARGE_PAYERS = ['none', 'worker', 'employer'] as const;
export type HousingChargePayer = (typeof HOUSING_CHARGE_PAYERS)[number];

export const HOUSING_BOOKING_STATUSES = ['active', 'checked_in', 'cancelled'] as const;
export type HousingBookingStatus = (typeof HOUSING_BOOKING_STATUSES)[number];

/** Housing events shown in the notification feed. */
export const HOUSING_EVENT_TYPES = ['checkout_changed', 'checkout_cleared', 'checkout_conflict'] as const;
export type HousingEventType = (typeof HOUSING_EVENT_TYPES)[number];

/** How a candidate was contacted (the contact log). */
export const CONTACT_CHANNELS = ['call', 'whatsapp', 'telegram', 'viber', 'email', 'meeting', 'other'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/** Recruitment direction: local staff (Moldova) or foreign staff (Nepal and other countries). */
export const RECRUITMENT_DIRECTIONS = ['local', 'foreign'] as const;
export type RecruitmentDirection = (typeof RECRUITMENT_DIRECTIONS)[number];

/** Which directions an employer is interested in. */
export const EMPLOYER_INTERESTS = ['local', 'foreign', 'both'] as const;
export type EmployerInterest = (typeof EMPLOYER_INTERESTS)[number];

/** Where a sales manager stands with an employer, in the usual order. */
export const EMPLOYER_STATUSES = [
  'new',
  'first_contact',
  'offer_sent',
  'awaiting',
  'interested',
  'callback',
  'prospect',
  'refused',
  'client',
  'paused',
] as const;
export type EmployerStatus = (typeof EMPLOYER_STATUSES)[number];

/** Why an employer refused; stored with the `refused` status. */
export const EMPLOYER_REFUSAL_REASONS = ['own_hr', 'no_need', 'no_foreign', 'no_local', 'terms', 'other'] as const;
export type EmployerRefusalReason = (typeof EMPLOYER_REFUSAL_REASONS)[number];

/**
 * Kinds of entries in an employer's history. `offer` is written automatically when an offer
 * is added in the offers block, `status` when the status changes; the rest are written by a manager.
 */
export const EMPLOYER_INTERACTION_TYPES = ['call', 'message', 'meeting', 'offer', 'follow_up', 'status'] as const;
export type EmployerInteractionType = (typeof EMPLOYER_INTERACTION_TYPES)[number];
export const MANUAL_INTERACTION_TYPES = ['call', 'message', 'meeting', 'follow_up'] as const satisfies readonly EmployerInteractionType[];

/** The client's reaction to a commercial offer. */
export const OFFER_REACTIONS = ['none', 'considering', 'interested', 'negotiating', 'accepted', 'declined'] as const;
export type OfferReaction = (typeof OFFER_REACTIONS)[number];

/** How a page was opened: `load` = fresh (address bar, refresh, first visit), `nav` = a link inside the app. */
export const PAGE_TIMING_KINDS = ['load', 'nav'] as const;
export type PageTimingKind = (typeof PAGE_TIMING_KINDS)[number];
