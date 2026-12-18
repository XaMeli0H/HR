ALTER TABLE `deadlines` ADD `dueTime` text;--> statement-breakpoint
ALTER TABLE `employerInteractions` ADD `nextContactTime` text;--> statement-breakpoint
ALTER TABLE `employers` ADD `nextContactTime` text;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `urgent` integer DEFAULT false NOT NULL;