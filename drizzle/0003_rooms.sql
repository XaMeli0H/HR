CREATE TABLE `roomRates` (
	`roomId` integer NOT NULL,
	`currency` text NOT NULL,
	`rateMicro` integer NOT NULL,
	PRIMARY KEY(`roomId`, `currency`)
);
--> statement-breakpoint
CREATE TABLE `roomSettings` (
	`roomId` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`roomId`, `key`)
);
--> statement-breakpoint
CREATE TABLE `rooms` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`createdAt` integer NOT NULL,
	`demo` text
);
--> statement-breakpoint
ALTER TABLE `candidates` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `candidates_room` ON `candidates` (`roomId`);--> statement-breakpoint
ALTER TABLE `commissionAccruals` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `commissionAccruals_room` ON `commissionAccruals` (`roomId`);--> statement-breakpoint
ALTER TABLE `deadlines` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `deadlines_room` ON `deadlines` (`roomId`);--> statement-breakpoint
ALTER TABLE `documents` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `documents_room` ON `documents` (`roomId`);--> statement-breakpoint
ALTER TABLE `employers` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `employers_room` ON `employers` (`roomId`);--> statement-breakpoint
ALTER TABLE `expenses` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `expenses_room` ON `expenses` (`roomId`);--> statement-breakpoint
ALTER TABLE `placements` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `placements_room` ON `placements` (`roomId`);--> statement-breakpoint
ALTER TABLE `reimbursements` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `reimbursements_room` ON `reimbursements` (`roomId`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `roomId` integer;--> statement-breakpoint
ALTER TABLE `stageHistory` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `stageHistory_room` ON `stageHistory` (`roomId`);--> statement-breakpoint
ALTER TABLE `users` ADD `roomId` integer;--> statement-breakpoint
ALTER TABLE `vacancies` ADD `roomId` integer NOT NULL DEFAULT 0;--> statement-breakpoint
CREATE INDEX `vacancies_room` ON `vacancies` (`roomId`);
--> statement-breakpoint
-- Hand-written from here on. `DEFAULT 0` above exists only because SQLite cannot add a
-- NOT NULL column without one; room 0 does not exist, and the application always names the room.
--
-- An installation that already has data: all of it becomes the first room. A fresh one
-- (at most the first account, nothing else) starts with no rooms: the host creates them.
INSERT INTO `rooms` (`id`, `name`, `createdAt`)
SELECT 1, 'Основная', CAST(strftime('%s', 'now') AS integer) * 1000
WHERE (SELECT count(*) FROM `users`) > 1
   OR EXISTS (SELECT 1 FROM `candidates`)
   OR EXISTS (SELECT 1 FROM `employers`)
   OR EXISTS (SELECT 1 FROM `vacancies`)
   OR EXISTS (SELECT 1 FROM `placements`)
   OR EXISTS (SELECT 1 FROM `expenses`)
   OR EXISTS (SELECT 1 FROM `reimbursements`)
   OR EXISTS (SELECT 1 FROM `documents`)
   OR EXISTS (SELECT 1 FROM `deadlines`)
   OR EXISTS (SELECT 1 FROM `currencyRates`)
   OR EXISTS (SELECT 1 FROM `settings`);
--> statement-breakpoint
UPDATE `candidates` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `commissionAccruals` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `deadlines` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `documents` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `employers` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `expenses` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `placements` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `reimbursements` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `stageHistory` SET `roomId` = 1;
--> statement-breakpoint
UPDATE `vacancies` SET `roomId` = 1;
--> statement-breakpoint
-- The earliest account that can still sign in becomes the host (above the rooms); the others
-- stay employees of the first room. (Only when every account is deactivated: the earliest one.)
UPDATE `users` SET `roomId` = 1
WHERE `id` <> coalesce((SELECT min(`id`) FROM `users` WHERE `disabledAt` IS NULL), (SELECT min(`id`) FROM `users`))
  AND EXISTS (SELECT 1 FROM `rooms` WHERE `id` = 1);
--> statement-breakpoint
-- An installation that was loaded with the demo data (HR_DEMO_SEED) says so, so that nobody
-- takes the made-up people for real ones; a load that broke off is marked incomplete.
UPDATE `rooms` SET
  `name` = 'Демо',
  `demo` = (SELECT `value` FROM `settings` WHERE `key` = 'demoSeed')
WHERE `id` = 1 AND (SELECT `value` FROM `settings` WHERE `key` = 'demoSeed') IN ('started', 'done');
--> statement-breakpoint
INSERT INTO `roomSettings` (`roomId`, `key`, `value`)
SELECT 1, `key`, `value` FROM `settings` WHERE `key` = 'baseCurrency' AND EXISTS (SELECT 1 FROM `rooms` WHERE `id` = 1);
--> statement-breakpoint
INSERT INTO `roomRates` (`roomId`, `currency`, `rateMicro`)
SELECT 1, `currency`, `rateMicro` FROM `currencyRates` WHERE EXISTS (SELECT 1 FROM `rooms` WHERE `id` = 1);
