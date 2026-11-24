# HRmanager v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Черновая рабочая первая версия HRmanager — веб-системы, где агентство ведёт иностранного кандидата от поиска до выхода на работу в Молдове и считает расходы и процент с зарплаты.

**Architecture:** Одно приложение Next.js (App Router): страницы — серверные компоненты, изменения — server actions. Вся предметная логика лежит в `src/features/<область>/service.ts` как обычные функции `(db, input)`, которые тестируются на базе в памяти; actions — тонкие обёртки (проверка входа, zod, вызов сервиса, `revalidatePath`). Данные — локальный файл SQLite, документы — папка на диске за слоем `storage`, чтобы позже заменить хранилище, не трогая остальное.

**Tech Stack:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, Drizzle ORM + `@libsql/client` (SQLite-файл `data/hr.db`), next-intl (язык в cookie, без префикса в адресе), zod, vitest, lucide-react, pnpm.

**Spec:** `docs/Анкета.md` (+ правила в `AGENTS.md`)

## Global Constraints

- Языки интерфейса: русский, румынский, английский (`ru`, `ro`, `en`); по умолчанию `ru`. Ни одной строки интерфейса в коде — только через сообщения. Наборы ключей в трёх языках совпадают.
- Вход только по логину и паролю; у всех сотрудников доступ ко всему (ролей нет).
- Светлая и тёмная тема; масштаб интерфейса настраивается (80–130 %, шаг 10) и меняет только интерфейс приложения (корневой `font-size`, все размеры в `rem`).
- Стиль минималистичный и понятный: нейтральная палитра, один акцентный цвет, системный шрифт.
- Этапы воронки — ровно в таком порядке: поиск, отбор, договорённость с работодателем, виза или разрешение, переезд, жильё, оформление, выход на работу, начисление процента.
- Деньги — только целые числа в минимальных единицах (bani/центы), никогда `float`. Валюты: `MDL`, `EUR`, `USD`; итоги — в базовой валюте (настройка, по умолчанию `MDL`).
- Даты — текст `YYYY-MM-DD`, периоды — `YYYY-MM`, отметки времени — целое число миллисекунд.
- Работаем локально. Сеть в песочнице — только `registry.npmjs.org`: никаких `next/font/google`, CDN, shadcn CLI, скачивания бинарников не из npm.
- Не трогать `AGENTS.md`, `CLAUDE.md`, `docs/Анкета.md`. Каталог `data/` — в `.gitignore`.
- Next.js 16 отличается от более старых версий (например, `proxy.ts` вместо `middleware.ts`, асинхронные `cookies()`/`params`): перед тем как писать код, сверяться с `node_modules/next/dist/docs/`.
- Интеграций (почта, мессенджеры, платежи, облака) в первой версии нет; напоминания — только внутри системы.

## Review Focus

1. Суммы, введённые «по-человечески»: `1 234,50`, `1234.5`, `0,1` + `0,2`, пустая строка, отрицательное число — разбор без потери копеек, мусор отклоняется с понятной ошибкой (тест в задаче 1, `money.test.ts`).
2. Повторное начисление процента: генерация за тот же период дважды или после смены процента не создаёт дублей и не переписывает уже существующие строки (тест в задаче 6).
3. Файлы с «плохими» именами: кириллица, пробелы, `../../etc/passwd`, два файла с одним именем — сохраняются внутри папки загрузок, не перетирают друг друга (тест в задаче 5).
4. Удаление записи, на которую ссылаются другие (работодатель с вакансиями, вакансия с трудоустройствами, кандидат с расходами и документами) — понятный отказ, а не падение и не «сироты» (тесты в задачах 2 и 3).
5. Доступ без входа: любая страница, любой action и скачивание файла без сессии — отказ/переход на вход (тест в задаче 1 для `authedAction`, в задаче 5 для выдачи файла).

---

## Структура файлов

```
proxy.ts                               переход на /login без cookie сессии
drizzle.config.ts, drizzle/            миграции
src/db/schema.ts                       ВСЕ таблицы (создаёт задача 1, дальше правится только по необходимости)
src/db/index.ts                        db, createDb(url), тип Db
src/db/migrate.ts                      применить миграции
src/db/seed.ts                         демо-данные (задача 9)
src/test/db.ts                         createTestDb() — база в памяти с миграциями
src/lib/{money,dates,stages,auth,action,storage}.ts
src/features/<область>/service.ts      логика; рядом service.test.ts, schema.ts (zod), actions.ts, компоненты
src/components/ui/*                    свои простые компоненты
src/components/shell/*                 боковое меню, верхняя панель, переключатели
src/i18n/request.ts, src/messages/<ru|ro|en>/<область>.json
src/app/(auth)/{login,setup}/page.tsx
src/app/(app)/layout.tsx               оболочка + requireUser()
src/app/(app)/{page,funnel,candidates,employers,vacancies,expenses,commission,deadlines,reports,settings}/...
src/app/api/files/[id]/route.ts        выдача документа после проверки входа
```

Области сообщений (файл на область в каждом языке, чтобы параллельные задачи не правили один файл): `common, nav, auth, settings, stages, candidates, employers, vacancies, placements, expenses, documents, deadlines, commission, reports, dashboard`.

## Схема данных (создаётся целиком в задаче 1)

Все `id` — целые автоинкрементные. `*Minor` — целые минимальные единицы. `*Bps` — сотые доли процента (10 % = 1000).

| Таблица | Поля |
|---|---|
| `users` | id, login (уникальный), name, passwordHash, createdAt |
| `sessions` | id (хэш токена), userId, expiresAt |
| `settings` | key (pk), value |
| `currencyRates` | currency (pk), rateMicro — курс к базовой валюте × 1 000 000 |
| `candidates` | id, firstName, lastName, country, birthDate?, phone?, email?, messenger?, passportNumber?, passportExpiry?, source?, profession?, languages?, notes?, stage, status (`active`/`rejected`/`withdrawn`), responsibleUserId?, createdAt, updatedAt |
| `stageHistory` | id, candidateId, fromStage?, toStage, at, userId, comment? |
| `employers` | id, name, idno?, address?, contactName?, contactPhone?, contactEmail?, notes?, createdAt |
| `vacancies` | id, employerId, title, location?, headcount, salaryMinor?, salaryCurrency, defaultCommissionBps?, status (`open`/`closed`), notes? |
| `placements` | id, candidateId, vacancyId, salaryMinor, currency, commissionBps, commissionMonths? (пусто = без срока), agreedAt, startDate?, endDate?, status (`agreed`/`working`/`ended`/`cancelled`), notes? |
| `commissionAccruals` | id, placementId, period, baseMinor, commissionBps, amountMinor, currency, baseAmountMinor, status (`accrued`/`received`), receivedAt?; уникально (placementId, period) |
| `expenses` | id, candidateId, category, stage?, date, amountMinor, currency, baseAmountMinor, reimbursableBy (`none`/`worker`/`employer`, по умолчанию `none`), description?, createdByUserId, createdAt |
| `reimbursements` | id, candidateId, payer (`worker`/`employer`), date, amountMinor, currency, baseAmountMinor, expenseId?, notes?, createdByUserId, createdAt |
| `documents` | id, candidateId, type, title?, fileName, storedPath, mimeType, sizeBytes, issuedAt?, expiresAt?, notes?, uploadedByUserId, createdAt |
| `deadlines` | id, candidateId?, title, dueDate, doneAt?, assignedUserId?, notes?, createdAt |

Перечисления в коде (подписи — в сообщениях): категории расходов `flight, visa, permit, housing, medical, documents, translation, transport, food, other`; типы документов `passport, visa, work_permit, residence_permit, contract, medical, diploma, criminal_record, insurance, photo, other`.

## Порядок

Строго по номерам `1 → 9`: исполнители работают по одному (общая рабочая папка, общая сборка), проверка задачи N идёт параллельно с выполнением задачи N+1. Каждая задача после выполнения проходит одну проверку независимым проверяющим. Общая проверка для любой задачи: `pnpm test && pnpm lint && pnpm build` — без ошибок; затем коммит в ветку `v1-draft`.

---

### Task 1: Основа — каркас, база, вход, оболочка, настройки

**Files:** всё из «Структуры файлов», кроме страниц областей задач 2–8 (для них — только пункты меню и пустые файлы сообщений `{}` во всех трёх языках).

**Produces:**
- `src/db/index.ts`: `db`, `createDb(url: string): Db`, `type Db`; `src/db/migrate.ts`: `migrate(db: Db): Promise<void>`; `src/test/db.ts`: `createTestDb(): Promise<Db>`.
- `src/lib/money.ts`: `CURRENCIES = ['MDL','EUR','USD'] as const`, `type Currency`, `parseMoney(input: string): number | null`, `formatMoney(minor: number, currency: Currency, locale: string): string`, `toBase(minor: number, rateMicro: number): number` (= `Math.round(minor * rateMicro / 1_000_000)`), `percentOf(minor: number, bps: number): number` (= `Math.round(minor * bps / 10_000)`).
- `src/lib/stages.ts`: `STAGES = ['search','selection','employer_agreement','visa_permit','relocation','housing','paperwork','working','commission'] as const`, `type Stage`, `stageIndex(s)`, `nextStage(s): Stage | null`.
- `src/lib/dates.ts`: `today(): string`, `daysBetween(from: string, to: string): number`, `monthOf(date: string): string`, `addMonths(period: string, n: number): string`, `comparePeriods(a, b): number`.
- `src/lib/auth.ts`: `hashPassword`, `verifyPassword` (scrypt из `node:crypto`), `createSession(db, userId)`, `destroySession`, `getCurrentUser(): Promise<User | null>`, `requireUser(): Promise<User>` (переход на `/login`). Cookie `hr_session`: httpOnly, sameSite=lax, 30 дней; в базе хранится sha256 токена.
- `src/lib/action.ts`: `type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> }`; `authedAction(schema, fn)` — отказ без сессии, разбор zod, вызов `fn(input, user)`.
- `src/features/settings/service.ts`: `getBaseCurrency(db)`, `getRates(db): Promise<Record<Currency, number>>` (у базовой валюты 1 000 000), `setRate(db, currency, rateMicro)`, `listUsers(db)`, `createUser(db, { login, name, password })`.
- `src/components/ui/`: `Button, Input, Textarea, Select, Field, Card, Badge, Table, Dialog, Tabs, EmptyState, PageHeader, ConfirmButton, MoneyInput`.
- Cookies интерфейса: `hr_theme` (`light`/`dark`/`system`), `hr_scale` (80–130), `NEXT_LOCALE`. Корневой layout ставит `<html lang data-theme style="font-size:…%">` на сервере, без мигания.

- [ ] **Шаг 1.** Каркас Next.js + Tailwind + vitest + ESLint в корне проекта, не затирая существующие файлы (при необходимости собрать во временной папке `$TMPDIR` и перенести). Скрипты: `dev, build, lint, test, db:generate, db:migrate, db:seed`. Если TypeScript 7 не дружит с Next — закрепить `typescript@^5.9`.
- [ ] **Шаг 2.** Тесты `src/lib/money.test.ts`, затем реализация: `parseMoney('1 234,50') === 123450`, `parseMoney('1234.5') === 123450`, `parseMoney('0,1')! + parseMoney('0,2')! === 30`, `parseMoney('') === null`, `parseMoney('abc') === null`, `parseMoney('-5') === null`, `parseMoney('1.234') === null` (три знака после разделителя), `toBase(45000, 19_500_000) === 877500`, `percentOf(1200000, 1000) === 120000`.
- [ ] **Шаг 3.** Тесты и реализация `stages` (`nextStage('search') === 'selection'`, `nextStage('commission') === null`, длина 9) и `dates` (`addMonths('2026-11', 3) === '2027-02'`, `monthOf('2026-01-31') === '2026-01'`, `daysBetween('2026-11-24','2026-12-01') === 7`).
- [ ] **Шаг 4.** `schema.ts` по таблице выше, миграция, `createTestDb()`; тест: миграции применяются на пустую базу, вставка и чтение пользователя работают, внешние ключи включены (`PRAGMA foreign_keys = ON`).
- [ ] **Шаг 5.** Вход: тесты `verifyPassword(pw, await hashPassword(pw)) === true`, неверный пароль → `false`; `authedAction` без пользователя возвращает `{ ok: false }` и не вызывает `fn`. Страницы `/setup` (доступна только пока нет ни одного пользователя — создаёт первого и входит), `/login`, выход; `proxy.ts`.
- [ ] **Шаг 6.** i18n: next-intl с языком из cookie, загрузка и слияние файлов областей; тест `messages.test.ts` — у `ru`, `ro`, `en` одинаковые наборы файлов и ключей.
- [ ] **Шаг 7.** Оболочка: боковое меню (Главная, Воронка, Кандидаты, Работодатели, Вакансии, Расходы, Процент, Сроки, Отчёты, Настройки), верхняя панель с переключателями темы, масштаба и языка, именем пользователя и выходом; токены цветов в `globals.css` для двух тем; компоненты `ui`.
- [ ] **Шаг 8.** Страница «Настройки»: сотрудники (список, добавить), базовая валюта и курсы валют.
- [ ] **Шаг 9.** Общая проверка; вручную: `pnpm dev` → `/setup` → вход → меню открывается, тема/масштаб/язык переключаются и сохраняются после перезагрузки. Коммит.

### Task 2: Кандидаты и воронка

**Files:** `src/features/candidates/*`, `src/app/(app)/candidates/**`, `src/app/(app)/funnel/page.tsx`, сообщения `candidates`, `stages`.

**Produces** (`features/candidates/service.ts`): `createCandidate(db, input, userId)` (этап `search`, запись в историю), `updateCandidate(db, id, input)`, `getCandidate(db, id)`, `listCandidates(db, { q?, stage?, status?, country? })`, `changeStage(db, { candidateId, toStage, comment? }, userId)` (любое направление, пишет `stageHistory`), `setStatus(db, id, status)`, `listStageHistory(db, candidateId)`, `deleteCandidate(db, id)`. Layout карточки `candidates/[id]/layout.tsx` с вкладками: Обзор (`/`), Работа (`/work`), Расходы (`/expenses`), Документы (`/documents`), Сроки (`/deadlines`), История (`/history`).

- [ ] Тесты: новый кандидат на этапе `search` и с одной записью истории; `changeStage` на тот же этап — ошибка; после трёх переходов в истории 4 записи в правильном порядке; поиск `q` находит по имени, фамилии и номеру паспорта без учёта регистра (в том числе кириллицу); `deleteCandidate` для кандидата с расходами или документами — понятный отказ.
- [ ] Реализация сервиса, actions, страниц: список с поиском и фильтрами, создание/редактирование, карточка (Обзор, История), доска воронки — 9 колонок с карточками кандидатов и переводом на следующий/любой этап.
- [ ] Общая проверка, коммит.

### Task 3: Работодатели и вакансии

**Files:** `src/features/employers/*`, `src/features/vacancies/*`, `src/app/(app)/employers/**`, `src/app/(app)/vacancies/**`, сообщения `employers`, `vacancies`.

**Produces:** `createEmployer, updateEmployer, getEmployer, listEmployers(db, { q? }), deleteEmployer` (отказ, если есть вакансии); `createVacancy, updateVacancy, getVacancy, listVacancies(db, { employerId?, status?, q? }), deleteVacancy` (отказ, если есть трудоустройства).

- [ ] Тесты: создание и чтение; отказы при удалении со связями; `listVacancies({ status: 'open' })` не возвращает закрытые.
- [ ] Реализация: списки, формы, карточка работодателя со списком его вакансий, страница вакансии (в задаче 6 там появятся трудоустроенные).
- [ ] Общая проверка, коммит.

### Task 4: Расходы на кандидата и их возврат

**Files:** `src/features/expenses/*`, `src/app/(app)/candidates/[id]/expenses/page.tsx`, `src/app/(app)/expenses/page.tsx`, сообщения `expenses`.

**Consumes:** `getRates`, `toBase`, `parseMoney`. **Produces:** `addExpense(db, input, userId)` (сам считает `baseAmountMinor` по текущему курсу), `updateExpense`, `deleteExpense`, `listExpenses(db, { candidateId?, category?, from?, to? })`, `expenseTotals(db, candidateId): Promise<{ baseTotalMinor: number; byCategory: Record<string, number>; reimbursableBaseMinor: number; reimbursedBaseMinor: number; outstandingBaseMinor: number }>` (`outstanding = max(0, reimbursable − reimbursed)`), `addReimbursement(db, input, userId)` (считает `baseAmountMinor` по текущему курсу), `deleteReimbursement`, `listReimbursements(db, { candidateId?, payer?, from?, to? })`.

Решение владельца №10: расходы возвращаются «по-разному» — у каждого расхода отметка, кто должен вернуть (`none` — никто, `worker` — работник, `employer` — работодатель), фактические возвраты записываются отдельно.

- [ ] Тесты: при курсе EUR 19,50 расход 450,00 EUR даёт `baseAmountMinor === 877500`; расход в базовой валюте переносится без изменений; смена курса не меняет уже записанные расходы; итог по кандидату = сумме `baseAmountMinor`; фильтр по датам включает границы; расход по умолчанию `reimbursableBy = 'none'`; при расходах к возврату на 1 780,00 и возврате 500,00 — `reimbursableBaseMinor === 178000`, `reimbursedBaseMinor === 50000`, `outstandingBaseMinor === 128000`; возврат больше ожидаемого не делает остаток отрицательным.
- [ ] Реализация: вкладка «Расходы» (таблица, добавление/правка/удаление, отметка «кто возвращает», итог в базовой валюте и по категориям, блок «Возвраты»: список, добавление/удаление, остаток к возврату), общая страница расходов с фильтрами.
- [ ] Общая проверка, коммит.

### Task 5: Документы

**Files:** `src/lib/storage.ts`, `src/features/documents/*`, `src/app/(app)/candidates/[id]/documents/page.tsx`, `src/app/api/files/[id]/route.ts`, сообщения `documents`.

**Produces:** `storage.save(candidateId, fileName, bytes): Promise<{ storedPath: string }>`, `storage.read(storedPath)`, `storage.remove(storedPath)` (корень — `data/uploads`, задаётся `HR_UPLOAD_DIR`); `addDocument, listDocuments(db, candidateId), getDocument, deleteDocument`; `documentStatus(expiresAt: string | null, today: string): 'none' | 'ok' | 'expiring' | 'expired'` (`expiring` — осталось 30 дней и меньше, срок «сегодня» — ещё `expiring`).

- [ ] Тесты: имя `../../etc/passwd` и кириллическое имя сохраняются внутри корня загрузок; два файла с одним именем не перетирают друг друга; `read` с путём за пределами корня — ошибка; `documentStatus` на границах (сегодня, +30, +31, вчера); удаление документа удаляет файл; выдача файла без сессии — 401.
- [ ] Реализация: вкладка «Документы» (загрузка до 20 МБ, тип, даты выдачи и окончания, статус срока, скачать, удалить).
- [ ] Общая проверка, коммит.

### Task 6: Трудоустройство и процент

**Files:** `src/features/placements/*`, `src/features/commission/*`, `src/app/(app)/candidates/[id]/work/page.tsx`, `src/app/(app)/commission/page.tsx`, правки `features/candidates/service.ts` (правило этапа) и страницы вакансии, сообщения `placements`, `commission`.

**Produces:** `createPlacement(db, input)` (подставляет зарплату и процент из вакансии), `updatePlacement`, `getActivePlacement(db, candidateId)`, `endPlacement(db, id, endDate)`; `features/commission/calc.ts`: `accrualPeriods(startDate: string, endDate: string | null, commissionMonths: number | null, upTo: string): string[]` — месяцы с месяца выхода по min(`upTo`, месяц окончания, выход + срок − 1); `features/commission/service.ts`: `generateAccruals(db, placementId, upTo): Promise<number>` (создаёт только недостающие периоды), `updateAccrual(db, id, { baseMinor })` (пересчитывает сумму), `markReceived(db, id, receivedAt)`, `listAccruals(db, { placementId?, period?, status? })`, `commissionTotals(db, candidateId): Promise<{ accruedBaseMinor: number; receivedBaseMinor: number }>`.

Правило этапа: `changeStage` в `working` или `commission` без трудоустройства в статусе `agreed`/`working` — отказ «сначала привяжите вакансию»; при переходе в `working` трудоустройство получает статус `working` и `startDate = today()`, если дата пуста.

- [ ] Тесты: `accrualPeriods('2026-11-24', null, 3, '2027-06')` → `['2026-11','2026-12','2027-01']`; без срока до `upTo` включительно; с `endDate` раньше срока — обрезается; `upTo` раньше выхода — пусто; зарплата 12 000,00 и 10 % → начисление 1 200,00; повторный `generateAccruals` возвращает 0 и ничего не меняет; смена процента у трудоустройства не трогает существующие начисления; `markReceived` меняет итоги `received`; правило этапа (отказ и автозаполнение).
- [ ] Реализация: вкладка «Работа» (привязка вакансии, зарплата, процент, срок, начисления по месяцам, отметка «получено»), общая страница «Процент» по месяцам с кнопкой «начислить до текущего месяца», трудоустроенные на странице вакансии.
- [ ] Общая проверка, коммит.

### Task 7: Сроки, напоминания и главная

**Files:** `src/features/deadlines/*`, `src/app/(app)/candidates/[id]/deadlines/page.tsx`, `src/app/(app)/deadlines/page.tsx`, `src/app/(app)/page.tsx`, сообщения `deadlines`, `dashboard`.

**Produces:** `createDeadline, completeDeadline, deleteDeadline`; `listReminders(db, { today, horizonDays, candidateId? }): Promise<Reminder[]>`, где `Reminder = { source: 'manual' | 'document' | 'passport'; id: number; candidateId: number | null; candidateName: string | null; title: string; dueDate: string; daysLeft: number; overdue: boolean }` — объединяет ручные сроки, окончания документов и паспортов, сортирует по дате; выполненные и кандидаты не в статусе `active` не попадают.

- [ ] Тесты: три источника попадают в один список в порядке дат; просроченное — `overdue: true` и отрицательный `daysLeft`; за горизонтом — не попадает, просроченное попадает всегда; выполненный срок исчезает.
- [ ] Реализация: вкладка и общая страница «Сроки» (просроченные выделены), главная: число кандидатов по этапам, ближайшие сроки, расходы и процент за текущий месяц, счётчик просроченных в меню.
- [ ] Общая проверка, коммит.

### Task 8: Отчёты

**Files:** `src/features/reports/*`, `src/app/(app)/reports/**`, сообщения `reports`.

**Produces:** `funnelReport(db)`, `expensesReport(db, { from?, to? })` (по категориям и по кандидатам), `commissionReport(db, { from?, to? })` (по месяцам: начислено/получено), `paybackReport(db)` → строки `{ candidateId, name, expensesBaseMinor, reimbursedBaseMinor, accruedBaseMinor, receivedBaseMinor, balanceMinor }` (`balance = received + reimbursed − expenses`), `employersReport(db)`, `toCsv(headers, rows): string`.

- [ ] Тесты: на маленьком наборе данных суммы отчётов совпадают с посчитанными вручную; `toCsv` экранирует кавычки, запятые и переносы строк и начинается с BOM (чтобы Excel открывал кириллицу).
- [ ] Реализация: страница отчётов с вкладками, фильтр периода, выгрузка CSV.
- [ ] Общая проверка, коммит.

### Task 9: Приёмочная проверка и демо-данные

**Files:** `src/test/acceptance.test.ts`, `src/db/seed.ts`, `README.md`.

- [ ] Тест из анкеты «один кандидат проходит все этапы, расходы и процент считаются верно»: кандидат проходит все 9 этапов по порядку (в истории 9 записей); курсы EUR 19,50 и USD 17,80; расходы 450,00 EUR + 1 200,00 MDL + 100,00 USD → итог 11 755,00 MDL; трудоустройство 12 000,00 MDL, 10 %, срок 3 месяца → три начисления по 1 200,00, всего 3 600,00; два отмечены полученными → получено 2 400,00; расход 100,00 USD отмечен «возвращает работник», записан возврат 500,00 MDL от работника → к возврату осталось 1 280,00; в отчёте окупаемости баланс 2 400,00 + 500,00 − 11 755,00 = −8 855,00. Трудоустройство создаётся с явной датой выхода `startDate` до перехода на этап `working` (иначе переход запрещён правилом задачи 6), начисления генерируются с `upTo` не раньше третьего месяца.
- [ ] `seed.ts`: демо-пользователь, 2 работодателя, 3 вакансии, ~8 кандидатов на разных этапах с расходами, документами и сроками.
- [ ] `README.md`: как запустить локально. Прогон сценария руками во встроенном просмотре Outpost.
- [ ] Общая проверка, коммит.

## После первой версии (не входит в план)

- Где хранить данные и документы с учётом молдавских требований к персональным данным, и где размещать систему — отдельное исследование перед выкладкой.
- Решение владельца №9: процент настраивается для каждого трудоустройства отдельно (процент, зарплата-основа, срок или без срока) — так и построена задача 6.
- Напоминания наружу (почта, Telegram), роли и права, импорт из Excel.
