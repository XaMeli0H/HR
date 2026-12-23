CREATE TABLE `vacancyRecruiters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`vacancyId` integer NOT NULL,
	`userId` integer NOT NULL,
	FOREIGN KEY (`vacancyId`) REFERENCES `vacancies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `vacancyRecruiters_room` ON `vacancyRecruiters` (`roomId`);--> statement-breakpoint
CREATE UNIQUE INDEX `vacancyRecruiters_pair` ON `vacancyRecruiters` (`vacancyId`,`userId`);--> statement-breakpoint
ALTER TABLE `candidates` ADD `languageCodes` text;--> statement-breakpoint
ALTER TABLE `candidates` ADD `attractedByUserId` integer REFERENCES users(id) ON DELETE set null;