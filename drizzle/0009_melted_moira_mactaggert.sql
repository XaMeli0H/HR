CREATE TABLE `pageTimings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`route` text NOT NULL,
	`kind` text NOT NULL,
	`ms` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pageTimings_at` ON `pageTimings` (`at`);