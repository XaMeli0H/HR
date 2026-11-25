CREATE TABLE `candidates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`firstName` text NOT NULL,
	`lastName` text NOT NULL,
	`country` text NOT NULL,
	`birthDate` text,
	`phone` text,
	`email` text,
	`messenger` text,
	`passportNumber` text,
	`passportExpiry` text,
	`source` text,
	`profession` text,
	`languages` text,
	`notes` text,
	`stage` text DEFAULT 'search' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`responsibleUserId` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`responsibleUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `commissionAccruals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`placementId` integer NOT NULL,
	`period` text NOT NULL,
	`baseMinor` integer NOT NULL,
	`commissionBps` integer NOT NULL,
	`amountMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`baseAmountMinor` integer NOT NULL,
	`status` text DEFAULT 'accrued' NOT NULL,
	`receivedAt` text,
	FOREIGN KEY (`placementId`) REFERENCES `placements`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commissionAccruals_placement_period` ON `commissionAccruals` (`placementId`,`period`);--> statement-breakpoint
CREATE TABLE `currencyRates` (
	`currency` text PRIMARY KEY NOT NULL,
	`rateMicro` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deadlines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer,
	`title` text NOT NULL,
	`dueDate` text NOT NULL,
	`doneAt` integer,
	`assignedUserId` integer,
	`notes` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assignedUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer NOT NULL,
	`type` text NOT NULL,
	`title` text,
	`fileName` text NOT NULL,
	`storedPath` text NOT NULL,
	`mimeType` text NOT NULL,
	`sizeBytes` integer NOT NULL,
	`issuedAt` text,
	`expiresAt` text,
	`notes` text,
	`uploadedByUserId` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploadedByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `employers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`idno` text,
	`address` text,
	`contactName` text,
	`contactPhone` text,
	`contactEmail` text,
	`notes` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer NOT NULL,
	`category` text NOT NULL,
	`stage` text,
	`date` text NOT NULL,
	`amountMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`baseAmountMinor` integer NOT NULL,
	`description` text,
	`reimbursableBy` text DEFAULT 'none' NOT NULL,
	`createdByUserId` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `placements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer NOT NULL,
	`vacancyId` integer NOT NULL,
	`salaryMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`commissionBps` integer NOT NULL,
	`commissionMonths` integer,
	`agreedAt` text NOT NULL,
	`startDate` text,
	`endDate` text,
	`status` text DEFAULT 'agreed' NOT NULL,
	`notes` text,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`vacancyId`) REFERENCES `vacancies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `reimbursements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer NOT NULL,
	`payer` text NOT NULL,
	`date` text NOT NULL,
	`amountMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`baseAmountMinor` integer NOT NULL,
	`expenseId` integer,
	`notes` text,
	`createdByUserId` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`expenseId`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stageHistory` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`candidateId` integer NOT NULL,
	`fromStage` text,
	`toStage` text NOT NULL,
	`at` integer NOT NULL,
	`userId` integer NOT NULL,
	`comment` text,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`login` text NOT NULL,
	`name` text NOT NULL,
	`passwordHash` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_login_unique` ON `users` (`login`);--> statement-breakpoint
CREATE TABLE `vacancies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`employerId` integer NOT NULL,
	`title` text NOT NULL,
	`location` text,
	`headcount` integer DEFAULT 1 NOT NULL,
	`salaryMinor` integer,
	`salaryCurrency` text DEFAULT 'MDL' NOT NULL,
	`defaultCommissionBps` integer,
	`status` text DEFAULT 'open' NOT NULL,
	`notes` text,
	FOREIGN KEY (`employerId`) REFERENCES `employers`(`id`) ON UPDATE no action ON DELETE no action
);
