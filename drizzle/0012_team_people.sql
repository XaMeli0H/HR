-- The team of the room «HR demo», for «who took the vacancy» and «responsible recruiter».
-- Other installations have no such room and get nobody. `no-login` is not a password hash, so
-- nobody can sign in until a password is set in the settings. Someone already entered by hand
-- under the same name is not added twice, only gets the duties.
UPDATE `users` SET `isSales` = 1, `isRecruiter` = 1 WHERE trim(`name`) = 'Татьяна Чобану' AND `roomId` IN (SELECT `id` FROM `rooms` WHERE trim(`name`) = 'HR demo');
--> statement-breakpoint
INSERT INTO `users` (`login`, `name`, `passwordHash`, `createdAt`, `roomId`, `isSales`, `isRecruiter`)
SELECT 'tatiana.chobanu', 'Татьяна Чобану', 'no-login', CAST(strftime('%s', 'now') AS INTEGER) * 1000, r.`id`, 1, 1
FROM (SELECT min(`id`) AS `id` FROM `rooms` WHERE trim(`name`) = 'HR demo') r
WHERE r.`id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `users` u WHERE u.`roomId` = r.`id` AND trim(u.`name`) = 'Татьяна Чобану');
--> statement-breakpoint
UPDATE `users` SET `isSales` = 1 WHERE trim(`name`) = 'Александр Лунгу' AND `roomId` IN (SELECT `id` FROM `rooms` WHERE trim(`name`) = 'HR demo');
--> statement-breakpoint
INSERT INTO `users` (`login`, `name`, `passwordHash`, `createdAt`, `roomId`, `isSales`, `isRecruiter`)
SELECT 'alexandr.lungu', 'Александр Лунгу', 'no-login', CAST(strftime('%s', 'now') AS INTEGER) * 1000, r.`id`, 1, 0
FROM (SELECT min(`id`) AS `id` FROM `rooms` WHERE trim(`name`) = 'HR demo') r
WHERE r.`id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `users` u WHERE u.`roomId` = r.`id` AND trim(u.`name`) = 'Александр Лунгу');
--> statement-breakpoint
UPDATE `users` SET `isRecruiter` = 1 WHERE trim(`name`) = 'Блановски Силуана' AND `roomId` IN (SELECT `id` FROM `rooms` WHERE trim(`name`) = 'HR demo');
--> statement-breakpoint
INSERT INTO `users` (`login`, `name`, `passwordHash`, `createdAt`, `roomId`, `isSales`, `isRecruiter`)
SELECT 'siluana.blanovski', 'Блановски Силуана', 'no-login', CAST(strftime('%s', 'now') AS INTEGER) * 1000, r.`id`, 0, 1
FROM (SELECT min(`id`) AS `id` FROM `rooms` WHERE trim(`name`) = 'HR demo') r
WHERE r.`id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `users` u WHERE u.`roomId` = r.`id` AND trim(u.`name`) = 'Блановски Силуана');
--> statement-breakpoint
UPDATE `users` SET `isRecruiter` = 1 WHERE trim(`name`) = 'Писика Ралука' AND `roomId` IN (SELECT `id` FROM `rooms` WHERE trim(`name`) = 'HR demo');
--> statement-breakpoint
INSERT INTO `users` (`login`, `name`, `passwordHash`, `createdAt`, `roomId`, `isSales`, `isRecruiter`)
SELECT 'raluca.pisica', 'Писика Ралука', 'no-login', CAST(strftime('%s', 'now') AS INTEGER) * 1000, r.`id`, 0, 1
FROM (SELECT min(`id`) AS `id` FROM `rooms` WHERE trim(`name`) = 'HR demo') r
WHERE r.`id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `users` u WHERE u.`roomId` = r.`id` AND trim(u.`name`) = 'Писика Ралука');
