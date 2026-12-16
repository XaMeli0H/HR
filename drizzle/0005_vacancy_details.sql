CREATE TABLE `vacancyCandidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`vacancyId` integer NOT NULL,
	`candidateId` integer NOT NULL,
	`stage` text DEFAULT 'proposed' NOT NULL,
	`clientFeedback` text,
	`addedByUserId` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`vacancyId`) REFERENCES `vacancies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`addedByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `vacancyCandidates_room` ON `vacancyCandidates` (`roomId`);--> statement-breakpoint
CREATE UNIQUE INDEX `vacancyCandidates_pair` ON `vacancyCandidates` (`vacancyId`,`candidateId`);--> statement-breakpoint
CREATE TABLE `vacancyFiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`vacancyId` integer NOT NULL,
	`fileName` text NOT NULL,
	`storedPath` text NOT NULL,
	`mimeType` text NOT NULL,
	`sizeBytes` integer NOT NULL,
	`uploadedByUserId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`vacancyId`) REFERENCES `vacancies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploadedByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `vacancyFiles_room` ON `vacancyFiles` (`roomId`);--> statement-breakpoint
ALTER TABLE `vacancies` ADD `openedAt` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `searchFrom` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `searchUntil` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `employmentType` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `schedule` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `requirements` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `duties` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `conditions` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `contactName` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `contactPhone` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `salaryMaxMinor` integer;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `salaryBasis` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `recruitmentFeeMinor` integer;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `responsibleUserId` integer REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `result` text;--> statement-breakpoint
/* Statuses: the old `open` is a vacancy being worked on; `closed` keeps its name. The column
   default stays `open` in databases made before 0005 (SQLite cannot change it); the
   application always writes the status itself. */
UPDATE `vacancies` SET `status` = 'in_progress' WHERE `status` = 'open';
