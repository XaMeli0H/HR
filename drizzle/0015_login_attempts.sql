CREATE TABLE `loginAttempts` (
	`login` text NOT NULL,
	`source` text NOT NULL,
	`failures` integer NOT NULL,
	`since` integer NOT NULL,
	`lockedUntil` integer,
	PRIMARY KEY(`login`, `source`)
);
--> statement-breakpoint
CREATE INDEX `loginAttempts_since` ON `loginAttempts` (`since`);