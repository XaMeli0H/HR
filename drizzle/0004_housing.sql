CREATE TABLE `auditLog` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`userId` integer,
	`at` integer NOT NULL,
	`entity` text NOT NULL,
	`entityId` integer NOT NULL,
	`action` text NOT NULL,
	`data` text,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `auditLog_room` ON `auditLog` (`roomId`);--> statement-breakpoint
CREATE INDEX `auditLog_entity` ON `auditLog` (`entity`,`entityId`);--> statement-breakpoint
CREATE TABLE `housingBeds` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`unitId` integer NOT NULL,
	`number` text NOT NULL,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`unitId`) REFERENCES `housingUnits`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingBeds_room` ON `housingBeds` (`roomId`);--> statement-breakpoint
CREATE INDEX `housingBeds_unit` ON `housingBeds` (`unitId`);--> statement-breakpoint
CREATE TABLE `housingBlocks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`bedId` integer NOT NULL,
	`fromDate` text NOT NULL,
	`toDate` text,
	`reason` text NOT NULL,
	`createdByUserId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`bedId`) REFERENCES `housingBeds`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingBlocks_room` ON `housingBlocks` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingBookings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`bedId` integer NOT NULL,
	`candidateId` integer,
	`guestName` text,
	`fromDate` text NOT NULL,
	`toDate` text,
	`status` text DEFAULT 'active' NOT NULL,
	`stayId` integer,
	`cancelReason` text,
	`createdByUserId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`bedId`) REFERENCES `housingBeds`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stayId`) REFERENCES `housingStays`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingBookings_room` ON `housingBookings` (`roomId`);--> statement-breakpoint
CREATE INDEX `housingBookings_bed` ON `housingBookings` (`bedId`);--> statement-breakpoint
CREATE TABLE `housingCosts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`propertyId` integer NOT NULL,
	`period` text NOT NULL,
	`category` text NOT NULL,
	`amountMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`notes` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`propertyId`) REFERENCES `housingProperties`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingCosts_room` ON `housingCosts` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingEvents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`type` text NOT NULL,
	`userId` integer,
	`stayId` integer,
	`date` text,
	`at` integer NOT NULL,
	`readAt` integer,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`stayId`) REFERENCES `housingStays`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingEvents_room` ON `housingEvents` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingLeases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`propertyId` integer NOT NULL,
	`unitId` integer,
	`landlordName` text NOT NULL,
	`landlordContact` text,
	`startDate` text NOT NULL,
	`endDate` text,
	`noticeDays` integer,
	`monthlyMinor` integer NOT NULL,
	`currency` text NOT NULL,
	`includes` text,
	`fileName` text,
	`storedPath` text,
	`mimeType` text,
	`status` text DEFAULT 'active' NOT NULL,
	`notes` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`propertyId`) REFERENCES `housingProperties`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`unitId`) REFERENCES `housingUnits`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingLeases_room` ON `housingLeases` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingLocations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`name` text NOT NULL,
	`managerUserId` integer,
	`notes` text,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`managerUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `housingLocations_room` ON `housingLocations` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingProperties` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`locationId` integer NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`ownership` text NOT NULL,
	`siteContactName` text,
	`siteContactPhone` text,
	`rules` text,
	`notes` text,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`locationId`) REFERENCES `housingLocations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingProperties_room` ON `housingProperties` (`roomId`);--> statement-breakpoint
CREATE TABLE `housingStayCharges` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`stayId` integer NOT NULL,
	`fromDate` text NOT NULL,
	`payer` text NOT NULL,
	`monthlyMinor` integer DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`stayId`) REFERENCES `housingStays`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingStayCharges_room` ON `housingStayCharges` (`roomId`);--> statement-breakpoint
CREATE UNIQUE INDEX `housingStayCharges_stay_from` ON `housingStayCharges` (`stayId`,`fromDate`);--> statement-breakpoint
CREATE TABLE `housingStays` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`bedId` integer NOT NULL,
	`candidateId` integer NOT NULL,
	`placementId` integer,
	`checkInDate` text NOT NULL,
	`plannedCheckOutDate` text,
	`plannedCheckOutSource` text,
	`actualCheckOutDate` text,
	`movedFromStayId` integer,
	`comment` text,
	`createdByUserId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`bedId`) REFERENCES `housingBeds`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`placementId`) REFERENCES `placements`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingStays_room` ON `housingStays` (`roomId`);--> statement-breakpoint
CREATE INDEX `housingStays_bed` ON `housingStays` (`bedId`);--> statement-breakpoint
CREATE INDEX `housingStays_candidate` ON `housingStays` (`candidateId`);--> statement-breakpoint
CREATE TABLE `housingUnits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`propertyId` integer NOT NULL,
	`floor` text,
	`number` text NOT NULL,
	`kind` text NOT NULL,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`propertyId`) REFERENCES `housingProperties`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `housingUnits_room` ON `housingUnits` (`roomId`);--> statement-breakpoint
ALTER TABLE `candidates` ADD `gender` text;