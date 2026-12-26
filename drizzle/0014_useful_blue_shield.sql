CREATE INDEX `deadlines_candidate` ON `deadlines` (`candidateId`);--> statement-breakpoint
CREATE INDEX `documents_candidate` ON `documents` (`candidateId`);--> statement-breakpoint
CREATE INDEX `expenses_candidate` ON `expenses` (`candidateId`);--> statement-breakpoint
CREATE INDEX `placements_candidate` ON `placements` (`candidateId`);--> statement-breakpoint
CREATE INDEX `reimbursements_candidate` ON `reimbursements` (`candidateId`);--> statement-breakpoint
CREATE INDEX `stageHistory_candidate` ON `stageHistory` (`candidateId`);--> statement-breakpoint
CREATE INDEX `vacancies_employer` ON `vacancies` (`employerId`);--> statement-breakpoint
CREATE INDEX `vacancyCandidates_candidate` ON `vacancyCandidates` (`candidateId`);