CREATE TABLE `passwordLinks` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` integer NOT NULL,
	`kind` text NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `users` ADD `isOwner` integer DEFAULT false NOT NULL;