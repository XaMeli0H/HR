CREATE TABLE `candidateContacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`roomId` integer NOT NULL,
	`candidateId` integer NOT NULL,
	`contactedOn` text NOT NULL,
	`channel` text NOT NULL,
	`result` text NOT NULL,
	`nextContactOn` text,
	`userId` integer,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `candidateContacts_room` ON `candidateContacts` (`roomId`);--> statement-breakpoint
CREATE INDEX `candidateContacts_candidate` ON `candidateContacts` (`candidateId`);