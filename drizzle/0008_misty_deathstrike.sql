CREATE TABLE `employerInteractions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`employerId` integer NOT NULL,
	`at` integer NOT NULL,
	`type` text NOT NULL,
	`direction` text,
	`result` text NOT NULL,
	`comment` text,
	`nextContactOn` text,
	`userId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`employerId`) REFERENCES `employers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `employerInteractions_room` ON `employerInteractions` (`roomId`);--> statement-breakpoint
CREATE INDEX `employerInteractions_employer` ON `employerInteractions` (`employerId`);--> statement-breakpoint
CREATE TABLE `employerOffers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`employerId` integer NOT NULL,
	`title` text NOT NULL,
	`direction` text,
	`sentOn` text NOT NULL,
	`reaction` text DEFAULT 'none' NOT NULL,
	`reactionComment` text,
	`agreedTerms` text,
	`fileName` text,
	`storedPath` text,
	`mimeType` text,
	`sizeBytes` integer,
	`userId` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`employerId`) REFERENCES `employers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `employerOffers_room` ON `employerOffers` (`roomId`);--> statement-breakpoint
CREATE INDEX `employerOffers_employer` ON `employerOffers` (`employerId`);--> statement-breakpoint
ALTER TABLE `employers` ADD `contactPosition` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `salesUserId` integer REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `employers` ADD `firstContactOn` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `source` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `interest` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `status` text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE `employers` ADD `nextContactOn` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `refusalReason` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `refusalComment` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `statusChangedAt` integer;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `direction` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `acceptedByUserId` integer REFERENCES users(id);--> statement-breakpoint
UPDATE `employers` SET `status` = 'client' WHERE EXISTS (SELECT 1 FROM `vacancies` WHERE `vacancies`.`employerId` = `employers`.`id` AND `vacancies`.`roomId` = `employers`.`roomId`);