# Module contracts

The interfaces between modules. `CLAUDE.md` says what to build; this file fixes the
names and shapes so parts built separately fit together. Changing a signature here means
updating every caller.

## 0. Conventions

- Native ES modules, relative imports with `.js` extension, 2-space indent, semicolons, single quotes, JSDoc on exports.
- Files stay under ~400 lines.
- Row objects use the Postgres column names (snake_case) everywhere: Dexie, outbox, UI. Plan generators return camelCase as in CLAUDE.md §6; the caller maps them.
- Days are `YYYY-MM-DD` strings. Timestamps are ISO strings.
- User text is **never** interpolated into `innerHTML`. Build DOM with `h()` (§5).
- `js/core/**` and `js/util/{dates,format,id}.js` have no DOM, network, Dexie or CDN imports, so they run under `node --test`.
- Only `js/db/*` may import Dexie or Supabase. Views import from `js/db/repo.js` only.

## 1. Rulings on the spec (also logged in DECISIONS.md)

1. **LWW and server time.** `updated_at` is set by the server on every write and is the delta-pull cursor. Comparing it would make "last to arrive" win, not "last edited". So every table also has `edited_at timestamptz not null default now()`, the client's edit time. The server trigger clamps `edited_at` to `now()` at most, and if an update's `edited_at` is older than the stored one, it keeps the stored row (bumping only `updated_at`). Pushes use `.select()` and apply the returned authoritative rows locally.
2. **Deterministic IDs.** Rows with a natural key (settings, goals by key, habit_checks by habit+date, daily_scores by date, weekly_reviews by week_start, and every seed row) use `deterministicId(userId, table, naturalKey)`, so two offline devices create the same row rather than colliding on a unique index. Everything else is uuid v4.
3. **Seeds.** `js/config.js` holds all seed data. The client builds complete rows and calls RPC `seed_user(p_seed jsonb)` = `{ [table]: row[] }`, which inserts with `on conflict do nothing` in one transaction.
4. **Offer confirm and revoke** are queued in the outbox as `op: 'rpc'` barriers: applied locally at once, then sent in order. The gated rows that follow cannot overtake them, and it works offline.
5. **Gate trigger vs upsert.** `before insert` triggers also fire for `insert … on conflict do update`. The gate trigger must let a row through when that `id` already exists, so edits to old logs still sync after a revoke.
6. `run_plan_sessions.completed_run_id` has no foreign key (it would be circular with `runs.plan_session_id`).

## 2. Database additions beyond CLAUDE.md §4

- All tables: `edited_at` (above).
- `settings.ai_extraction boolean not null default false`; `settings.base_weekly_km numeric default 15`, `settings.long_run_km numeric default 8` (plan inputs).
- `savings_goals.key` unique per user; `target_amount` nullable.
- `body_metrics`, `sleep_logs`: several rows per date allowed; the UI edits the existing one.
- `races.goal_time` is stored as integer seconds in **`goal_time_s`** (an interval is awkward in JS). `bike_purchase."where"` is named **`purchased_at_shop`** (`where` is reserved).
- Notes for the EBC module: `treks.notes text`. `races.notes text`.
- Unique: `(user_id, key)` on goals and savings_goals; `(user_id)` settings; `(habit_id, date)`; `(user_id, date)` daily_scores; `(user_id, week_start)` weekly_reviews.

RPCs (all `security invoker`, `set search_path = ''`, executable by `authenticated` only):

```
gate_open() returns boolean                     -- for auth.uid()
seed_user(p_seed jsonb) returns void
confirm_offer(p_offer jsonb, p_application_id uuid default null,
              p_first_payday date default null) returns void
     -- p_offer is a full offers row including id. Idempotent for the same offer id.
     -- computes the payday itself when p_first_payday is null (15th / last day, strictly after start_date)
revoke_offer(p_offer_id uuid) returns void      -- idempotent
set_manual_unlock(p_on boolean) returns void    -- settings + goals status + gate_events
compute_daily_score() is NOT built: §4.10 says the client writes daily_scores; one implementation avoids drift.
```
While `manual_unlock` is on, revoking leaves goals active. Turning manual unlock off re-seals gated goals unless a confirmed offer exists. A goal already `done` is never changed by the gate.

### Table list, in foreign-key order (`js/db/tables.js` exports `TABLES`)

settings, goals, companies, applications, application_events, offers, gate_events, outreach,
bikes, bike_purchase, races, run_plan_sessions, runs, treks, trek_plan_sessions, checklist_items,
workouts, workout_sets, body_metrics, meditation_sessions, trainer_sessions, journal_entries, sleep_logs,
categories, transactions, savings_goals, savings_contributions, quick_meals, meals, water_logs,
habits, habit_checks, daily_scores, weekly_reviews

## 3. Core (`js/core`) and util

```js
// util/dates.js — tz defaults to 'America/New_York'
today(tz?, now = new Date()) → iso          addDays(iso, n)      diffDays(aIso, bIso) // b - a
weekday(iso) → 0..6 (0 = Sunday)            startOfWeek(iso)     // Monday
endOfWeek(iso)  isSunday(iso)  rangeDays(fromIso, toIso) → iso[] // inclusive
startOfMonth(iso)  endOfMonth(iso)  addMonths(iso, n)
firstSundayOfNovember(year)   nextPayday(startIso) // 15th or last day, strictly after
formatDay(iso, opts?) → 'Mon, Nov 7'        isValidIso(s)
// util/format.js
formatMoney(amount, currency='USD')  formatPace(sPerKm, units='km') → '5:30 /km'
formatDuration(s) → '1:52:30'  parseDuration('1:52:30'|'52:30') → s|null
formatDistance(km, units)  kmToMi  miToKm  formatNumber(n, digits)
// util/id.js
uuid()   deterministicId(...parts) → uuid string (sync, stable, RFC-4122 shaped, version nibble 5)

// core/gate.js
gateOpen({ offers, settings }) → bool   // ignores rows with deleted_at
isUnlocked(goalKey, { goals, offers, settings }) → bool
// core/offer-parse.js
parseOffer(text, { knownCompanies = [] }) → { company, role, startDate, salaryAmount, salaryPeriod, currency }
     // each is { value, confidence }; value null and confidence 0 when missing
// core/diet-guard.js
FORBIDDEN: string[]    checkFood({ name, ingredients }) → { ok, matches: string[] }
     // word-boundary aware incl. plurals: "ham" must not block "graham cracker"/"shamrock"; "goat cheese" IS blocked? no: allow "goat cheese". SQL mirrors this list exactly.
// core/plan-half.js  → [{ date, weekNo, kind, targetKm, targetPaceSPerKm, description }]
generateHalfPlan({ raceDate, startDate, baseWeeklyKm, longRunKm, units, goalTimeS }) → { sessions, mode: 'full'|'compressed'|'finish_safely', weeks }
// core/plan-ebc.js
generateEbcPlan({ trekStart, startDate, halfSessions = [] }) → { sessions: [{ date, weekNo, kind, target, description }], mode, weeks }
// core/streaks.js
currentStreak(dates: iso[], todayIso, { isScheduled = () => true } = {}) → n   // today not done yet doesn't break it
longestStreak(dates, { isScheduled }?) → n
isHabitScheduled(habit, iso) → bool   // schedule: 'daily' | 'weekdays' | { days: [0..6] } (jsonb)
// core/score.js
dailyScore(input) → { score, breakdown: { habits|training|career|mind|nutrition: { weight, fraction, active, points } } }
  input = { habits: { scheduled, done }, training: { active, planned: kind|null, done }, career: { active, appsThisWeek, outreachThisWeek, weeklyAppTarget, weeklyOutreachTarget, daysElapsed /*1..7*/ },
            mind: { active, morning, evening }, nutrition: { active, proteinG, proteinTarget, waterMl, waterTarget } }
weeklyScore(dailyScores: number[], reviewCompleted) → number
// core/progress.js — each returns 0..100
careerProgress({ applications, gateOffer })  bikeProgress({ bikes, savedAmount, targetAmount, purchased })
halfProgress({ sessions, todayIso, raceDone })  ebcProgress({ sessions, checklist, savedAmount, targetAmount })
fitnessMindProgress({ workouts, meditations, todayIso })
lifeAdminProgress({ expenseDays, proteinHitDays, habitDays /* {date, fraction}[] */, todayIso })
// core/money.js
monthSummary(transactions, categories, monthIso) → { income, expense, net, byCategory: [{ category, spent, budget, pct }] }
projectSavings({ target, saved, monthly, fromIso }) → { completeOn: iso|null, months: n|null }
parseCsv(text) → { rows: [{ date, amount, kind, category, note }], errors: [{ line, message }] }  // quoted fields, M/D/YYYY or ISO, negative = expense
```

## 4. Data layer (`js/db`)

```js
// config.js
SUPABASE_URL, SUPABASE_ANON_KEY   // blank until Sid fills them; on localhost, blank falls back to the local Supabase stack
GATE_DEFAULTS, SEED, buildSeed(userId, todayIso) → { [table]: row[] }

// db/repo.js — the only data API for UI
repo.list(table, { where: {col: val}, from, to /* on `date`, inclusive */, dateField='date', orderBy, desc, limit }) → Promise<row[]>  // never returns soft-deleted
repo.get(table, id)            repo.first(table, where)
repo.save(table, partial) → Promise<row>       // insert or merge-update; fills id, user_id, created_at, updated_at, edited_at; queues outbox
repo.saveMany(table, partials) → Promise<row[]>
// save and saveMany also tick the seeded habit a log completes (core/auto-habits.js), in the same transaction. Pulls, imports and removals never do.
repo.remove(table, id)  repo.removeMany(table, ids)          // soft delete
repo.settings() → row          repo.updateSettings(patch)
repo.isLoaded() → Promise<boolean>   // false until the first full download on this device (or after a reset) has finished
repo.gateState() → { open, offers, settings, goals, offer /* confirmed one or null */ }
repo.checkHabit(habitId, date, count)          repo.upsertByDate('daily_scores', {...})  // deterministic ids; also weekly_reviews by week_start
repo.confirmOffer({ offer, applicationId }) → Promise<void>  repo.revokeOffer(offerId)  repo.setManualUnlock(on)
repo.saveOfferFile(offerId, file) → Promise<{ path }>  // Blob stored locally, upload queued
repo.discardOfferFile(path) → Promise<boolean>  // delete a replaced or unconfirmed letter here and in Storage, queued when offline; false (and kept) when a confirmed offer uses it
repo.offerFileUrl(path) → Promise<string|null>
repo.extractOfferAI(offerId, path) → Promise<object>   // throws when offline
repo.subscribe(tables: string[], cb) → unsubscribe      // fires (debounced) after local writes and pulls
repo.onLogged((table, days: iso[]) => void) → unsubscribe   // days a write on this device belongs to, old and new; the score keeper uses it to rescore earlier days
repo.exportJson() → object     repo.previewImport(obj) → { ok, error?, counts }    repo.importJson(obj)
repo.resetLocal()              repo.today() → iso in the user's timezone (sync, cached)
```
Saving to a gated table while sealed throws `GateError` (`err.code === 'GATE_SEALED'`). Saving a forbidden quick meal throws `DietError` (`'DIET_FORBIDDEN'`). Both have a user-readable `message`.

```js
// db/remote.js
isConfigured()  client()  getSession() // resolves from the stored session when offline
onAuthChange(cb)  sendMagicLink(email)  signOut()
// db/sync.js
startSync(userId)  stopSync()  syncNow()  onStatus(cb) → unsubscribe  // cb({ state:'synced'|'syncing'|'offline'|'error', queued, lastSyncedAt, errors:[{table,id,message,seq,rpc?}] })
retryFailed()  discardFailed(seq)
```

## 5. UI kit (`js/ui`)

```js
// ui/dom.js
h(tag, props, ...children) → Element   // props: class, dataset, on: {click}, style object, attributes; children: nodes, strings, arrays, null/false skipped
svg(tag, props, ...children)           clear(el)   mount(el, ...children)
field({ label, name, type='text', value, required, options, hint, inputmode, min, max, step, placeholder, rows }) → label element (type: text|number|date|select|textarea|checkbox|url|email)
formData(form) → object                // numbers parsed, '' → null, checkbox → bool
// ui/components/*
ring({ value, size=120, stroke=8, color='cyan'|'violet', label, sub, animate }) → Element       // tick-mark gauge
sparkline({ values, width, height, color, label })
barChart({ labels, series: [{ name, values, color }], height, unit, label })  // accessible: role=img + text summary; lineChart(same)
progressBar({ value, max, color, label })
sealedCard({ goal, preview, onDrop })
openModal({ title, body, actions, onClose, wide }) → { close, el }    confirmDialog({ title, message, confirmLabel, danger, requireText }) → Promise<bool>
toast(message, { kind='info'|'ok'|'warn'|'error', actionLabel, onAction })
openQuickLog(initialType?)
moduleHeader({ title, subtitle, ring, actions: [{ label, onClick, kind='primary'|'ghost'|'danger', icon }] })
panel({ title, actions, class }, ...children)   emptyState({ title, body, actionLabel, onAction })   dataRow({ title, meta, value, badge, onEdit, onDelete })
badge(text, kind)  segmented({ options:[{value,label}], value, onChange, label })
icon(name)                              // inline SVG set
formModal({ title, fields: fieldSpec[], values, submitLabel, onSubmit(data) → Promise, onDelete })  // shows thrown err.message inline
```

### Views
Each `js/ui/views/<name>.js` exports `render(root, { params, repo, navigate }) → Promise<void | cleanup>`. The router clears `root`, awaits `render`, and calls `cleanup` on leave. A view subscribes with `repo.subscribe` and re-renders its own content; it must not lose a half-typed form when a sync arrives (forms live in modals).
Gated views start with `if (!isUnlocked(key, state)) return renderSealed(root, key, …)` from `ui/components/sealed-card.js`.

Routes: `#dashboard #career #bike #half #ebc #fitness #mind #money #diet #habits #review #settings #offer` plus hub pages `#train` and `#more` for the phone tab bar.

CSS classes shared by views are documented at the top of `css/components.css`; a view needing its own styles adds `css/views/<name>.css` (linked in index.html).

## 6. Helpers shared between views

```js
// ui/goal-progress.js (dashboard agent) — loads the rows and calls core/progress.js
goalProgress(repo, goalKey) → Promise<0..100>       allGoalProgress(repo) → Promise<{ [key]: number }>
// ui/day-score.js (dashboard agent)
computeDayScore(repo, iso) → Promise<{ score, breakdown }>    // builds the input for core/score.js
refreshDailyScore(repo, iso) → Promise<{ score, breakdown }>  // computes, and saves only when it changed
// ui/training-plans.js (training agent)
createTrainingPlans(repo, { startDate, only?: 'half'|'ebc', replaceFuture = false }) → Promise<{ half, ebc }>
     // each: { created, skipped, mode }. Without replaceFuture, does nothing for a plan that already has sessions.
     // With it, replaces only sessions after today that have no logged run / are not completed.
planSummary(repo) → Promise<{ halfExists, ebcExists }>
// ui/savings.js (money agent)
savingsPanel(repo, key: 'bike'|'ebc') → Promise<Element>   // bar, projected date, set target, add contribution (respects the gate)
savedAmount(repo, key) → Promise<{ saved, target, currency, goal }>
// ui/applications.js (career agent)
openApplicationForm(repo, application?)    nextCareerAction(repo, todayIso) → Promise<{ kind:'follow_up'|'target'|'clear', title, detail, application? }>
```
Import components from `ui/components/index.js`. Units: store km/kg/ml always; show distances through `format.js` using `settings.units`, and convert input back to km.

## 7. Health sync and career progress

- `settings.monthly_cap` (null = no cap), `settings.cold_after_days` (default 21).
- `workouts`, `sleep_logs`, `body_metrics` have `source` (`hevy` | `google_health` | null for hand-logged) and `external_id`; `workouts.started_at`. New synced table `step_logs (date, steps, source)`.
- `workouts.kind` includes `walk`. Measured, null when logged by hand: `workouts.activity, distance_km, avg_hr, max_hr, kcal, elevation_m, zone_min`.
- New synced table `health_days`, one row per day, columns in `20261225010000_health_days.sql`. Pull skips it quietly while the database does not have it yet (`NEW_TABLES` in `js/db/tables.js`).
- `js/core/training-match.js` is pure: `allRuns`, `withRecordedRuns`, `withRecordedTrek`, `weeksOnFeet`, `longEfforts`. Rows it returns are for display and progress. Never save them.
- `js/core/baseline.js`: `againstUsual(rows, column, { today })`. `js/ui/views/fitness-recovery.js`: `recoveryPanel({ days, sleep, metrics, today })`.
- To make connected accounts read their 90 days again, raise `VERSION` in `supabase/functions/health-sync/google.js`. A new daily type in `signals.js` needs no raise.
- `health_connections` is server-only: never synced, absent from `TABLES`, unreadable by the client.
- Edge Function `health-sync` (bearer JWT) takes `{ action }`: `status`, `connect_hevy { api_key }`, `google_start { client_id, client_secret, return_to }` → `{ url }`, `sync`, `disconnect { provider }`. `GET /health-sync/callback` finishes Google's OAuth.
- `js/db/health.js` wraps it for the UI: `healthStatus()`, `connectHevy(key)`, `startGoogle({...})`, `syncHealth({ force })`, `disconnectHealth(provider)`. Imported rows reach the UI through the normal pull.
- `js/core/funnel.js` is pure: conversion, response rate, days since last contact, cold applications.
