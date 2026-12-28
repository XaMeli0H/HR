CREATE TABLE `searchConditions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`requestId` integer NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`origin` text DEFAULT 'user' NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`requestId`) REFERENCES `searchRequests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `searchConditions_request` ON `searchConditions` (`requestId`);--> statement-breakpoint
CREATE TABLE `searchDailyRequests` (
	`roomId` integer NOT NULL,
	`day` text NOT NULL,
	`sourceId` integer NOT NULL,
	`requestId` integer NOT NULL,
	`reviewed` integer DEFAULT 0 NOT NULL,
	`fits` integer DEFAULT 0 NOT NULL,
	`maybe` integer DEFAULT 0 NOT NULL,
	`no` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`roomId`, `day`, `sourceId`, `requestId`),
	FOREIGN KEY (`sourceId`) REFERENCES `searchSources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requestId`) REFERENCES `searchRequests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `searchDailyRequests_source` ON `searchDailyRequests` (`sourceId`);--> statement-breakpoint
CREATE INDEX `searchDailyRequests_request` ON `searchDailyRequests` (`requestId`);--> statement-breakpoint
CREATE TABLE `searchDailySources` (
	`roomId` integer NOT NULL,
	`day` text NOT NULL,
	`sourceId` integer NOT NULL,
	`received` integer DEFAULT 0 NOT NULL,
	`repeats` integer DEFAULT 0 NOT NULL,
	`dropped` integer DEFAULT 0 NOT NULL,
	`screenedOut` integer DEFAULT 0 NOT NULL,
	`expired` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`roomId`, `day`, `sourceId`),
	FOREIGN KEY (`sourceId`) REFERENCES `searchSources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `searchDailySources_source` ON `searchDailySources` (`sourceId`);--> statement-breakpoint
CREATE TABLE `searchItems` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`sourceId` integer NOT NULL,
	`externalId` text NOT NULL,
	`authorName` text,
	`authorKey` text,
	`text` text,
	`folded` text,
	`url` text,
	`postedAt` integer,
	`receivedAt` integer NOT NULL,
	`textHash` text NOT NULL,
	`contactsHash` text,
	`sameAsId` integer,
	`similar` integer DEFAULT false NOT NULL,
	`screenState` text DEFAULT 'waiting' NOT NULL,
	`claimToken` text,
	`claimUntil` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`seenBy` text NOT NULL,
	`expiresAt` integer NOT NULL,
	FOREIGN KEY (`sourceId`) REFERENCES `searchSources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sameAsId`) REFERENCES `searchItems`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `searchItems_external` ON `searchItems` (`sourceId`,`externalId`);--> statement-breakpoint
CREATE INDEX `searchItems_queue` ON `searchItems` (`roomId`,`screenState`);--> statement-breakpoint
CREATE INDEX `searchItems_text` ON `searchItems` (`roomId`,`textHash`);--> statement-breakpoint
CREATE INDEX `searchItems_sameAs` ON `searchItems` (`sameAsId`);--> statement-breakpoint
CREATE INDEX `searchItems_expires` ON `searchItems` (`expiresAt`);--> statement-breakpoint
CREATE TABLE `searchMatches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`requestId` integer NOT NULL,
	`itemId` integer NOT NULL,
	`reason` text NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`claimToken` text,
	`claimUntil` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`requestVersion` integer,
	`verdict` text,
	`score` integer,
	`explanation` text,
	`toClarify` text,
	`answers` text,
	`facts` text,
	`contacts` text,
	`rating` text DEFAULT 'none' NOT NULL,
	`ratingReason` text,
	`ratedByUserId` integer,
	`ratedAt` integer,
	`hidden` integer DEFAULT false NOT NULL,
	`candidateId` integer,
	`movedAt` integer,
	`createdAt` integer NOT NULL,
	`reviewedAt` integer,
	`expiresAt` integer,
	FOREIGN KEY (`requestId`) REFERENCES `searchRequests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`itemId`) REFERENCES `searchItems`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ratedByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `searchMatches_pair` ON `searchMatches` (`requestId`,`itemId`);--> statement-breakpoint
CREATE INDEX `searchMatches_item` ON `searchMatches` (`itemId`);--> statement-breakpoint
CREATE INDEX `searchMatches_queue` ON `searchMatches` (`roomId`,`state`);--> statement-breakpoint
CREATE TABLE `searchRequests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`text` text NOT NULL,
	`brief` text NOT NULL,
	`language` text DEFAULT 'ru' NOT NULL,
	`vacancyId` integer,
	`state` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`createdByUserId` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`vacancyId`) REFERENCES `vacancies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `searchRequests_room` ON `searchRequests` (`roomId`,`state`);--> statement-breakpoint
CREATE TABLE `searchSources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`kind` text NOT NULL,
	`externalId` text NOT NULL,
	`title` text NOT NULL,
	`url` text,
	`enabled` integer DEFAULT true NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `searchSources_place` ON `searchSources` (`roomId`,`kind`,`externalId`);--> statement-breakpoint
CREATE TABLE `searchUsage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`month` text NOT NULL,
	`day` text NOT NULL,
	`step` text NOT NULL,
	`requestId` integer,
	`model` text NOT NULL,
	`state` text NOT NULL,
	`costMicroUsd` integer NOT NULL,
	`inputTokens` integer DEFAULT 0 NOT NULL,
	`outputTokens` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`requestId`) REFERENCES `searchRequests`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `searchUsage_month` ON `searchUsage` (`roomId`,`month`);--> statement-breakpoint
CREATE INDEX `searchUsage_request` ON `searchUsage` (`requestId`);