# CLAUDE.md — Athlete OS

This file is the source of truth for building and maintaining **Athlete OS**, Siddarth's personal life operating system. Read it fully at the start of every session. If something here conflicts with a request in chat, follow the chat request and then update this file so the two agree.

---

## 1. What we are building

A personal, single-user "life OS" that runs as an installable PWA on a laptop and an Android phone. It tracks six 2027 goals plus the daily systems (training, meditation, money, diet, habits) that feed them.

The defining feature is the **Offer Gate**: the bike, the half marathon and Everest stay sealed until Siddarth drops his offer letter into the app. Dropping the letter extracts the offer details, he confirms them, and the rest of the OS comes online: training plans generate backwards from race and trek dates, the bike purchase step opens, and savings goals start funding from the first paycheck.

### The user
- Siddarth (Sid), robotics engineer in Boston (Longwood area, no car). Just finished an MS in Robotics; job hunting for humanoid robotics roles.
- Diet: **eggetarian plus occasional seafood. No chicken, no red meat, no pork.** Never suggest, seed, or quick-add those. This is a hard rule (see §7.9).
- Practices Heartfulness meditation as a practitioner and a trainer.

### The six goals (each is a module)
| Key | Goal | Gated by offer? |
|---|---|---|
| `career` | Full-time role at a humanoid robotics company. First choice: Humanoid (thehumanoid.ai) | No — always active |
| `bike` | Research and buy first bike with first salary | Yes |
| `half_marathon` | Finish the BAA Half Marathon, November 2027 (date editable) | Yes |
| `ebc` | Complete Everest Base Camp trek by end of 2027 (default window December 2027, after the half marathon) | Yes |
| `fitness_mind` | Get stronger physically and mentally, deepen meditation | No — open from day one |
| `life_admin` | Manage expenses, diet, and daily habits | No — open from day one |

The gate list is data, not code: it lives in the `goals.gated_by_offer` column and is seeded from `GATE_DEFAULTS` in `js/config.js`. Changing which goals are gated must never require touching module code.

---

## 2. Architecture (decided — do not change without asking)

GitHub Pages only serves static files, so the database lives in **Supabase** (managed Postgres + Auth + Storage + Edge Functions). The frontend stays static and deploys to GitHub Pages with no build step.

```
 Phone / Laptop (PWA, vanilla JS)
   ├─ UI modules (ES modules)
   ├─ Local store: IndexedDB via Dexie  ← works fully offline
   ├─ Sync engine: outbox queue ⇄ Supabase (row-level last-write-wins)
   └─ Service worker: app shell cache
            │  HTTPS (supabase-js, anon key + user JWT)
            ▼
 Supabase
   ├─ Postgres: all tables, RLS on every table (user_id = auth.uid())
   ├─ RPC functions: confirm_offer(), revoke_offer(), compute_daily_score()
   ├─ Storage: private bucket `offer-letters`
   ├─ Auth: password (emailed link as fallback), signups disabled after Sid's account exists
   ├─ Edge Function `extract-offer` (optional AI extraction, Anthropic key as secret)
   └─ Edge Function `health-sync` (Hevy and Google Health import, see docs/HEALTH.md)
```

Rules:
- **Local-first.** Every read in the UI comes from IndexedDB. Every write goes to IndexedDB first, then into an outbox. The sync engine pushes the outbox and pulls remote changes. The app must be fully usable offline.
- **Postgres is the source of truth** once synced. IndexedDB is a cache plus a write-ahead queue.
- **Conflict rule:** per row, highest `updated_at` wins. Deletes are soft (`deleted_at`) so they sync.
- The Supabase **anon key and project URL are public by design** and may be committed in `js/config.js`. Security comes from RLS.
- **Never** commit or ship the Supabase `service_role` key or the Anthropic API key. The Anthropic key exists only as an Edge Function secret.
- No frameworks, no bundler, no TypeScript compile step. Plain HTML, CSS, vanilla JS ES modules. JSDoc types are welcome.

### Pinned CDN dependencies
Load from `https://cdn.jsdelivr.net/npm/` with exact versions. Before adding or bumping one, check npm and use a version at least 14 days old.
- `@supabase/supabase-js` (ESM build, `+esm`)
- `dexie` (ESM build)
- `chart.js` (UMD) — or hand-made SVG for rings and sparklines
- `pdfjs-dist` (for reading the offer letter in the browser; load its worker from the same version)

Record the exact versions in `js/vendor.js` (single place that imports them) and in §12 of this file.

---

## 3. Repository layout

```
athlete-os/
├─ CLAUDE.md                 ← this file
├─ README.md                 ← setup + deploy steps for Sid (§11)
├─ docs/
│  ├─ BRIEF.md               ← original product brief (verbatim)
│  └─ DECISIONS.md           ← append-only log of design/arch decisions
├─ index.html                ← app shell
├─ manifest.webmanifest
├─ sw.js                     ← service worker (root scope)
├─ offline.html
├─ assets/
│  ├─ icons/                 ← 192, 512, maskable 512 PNG + SVG source
│  └─ fonts/                 ← only if self-hosting; otherwise Google Fonts
├─ css/
│  ├─ tokens.css             ← colors, type scale, spacing, radii, motion
│  ├─ base.css
│  ├─ layout.css             ← sidebar (desktop) / bottom tabs (mobile)
│  └─ components.css         ← rings, cards, sealed state, forms, tables
├─ js/
│  ├─ main.js                ← boot, auth check, router start
│  ├─ config.js              ← SUPABASE_URL, SUPABASE_ANON_KEY, GATE_DEFAULTS, seeds
│  ├─ vendor.js              ← all CDN imports, pinned
│  ├─ router.js              ← hash router (#dashboard, #career, …)
│  ├─ db/
│  │  ├─ local.js            ← Dexie schema (mirrors Postgres tables)
│  │  ├─ remote.js           ← supabase client, auth helpers
│  │  ├─ sync.js             ← outbox push, delta pull, realtime, status
│  │  └─ repo.js             ← CRUD API the UI uses (never touches Dexie/Supabase directly)
│  ├─ core/                  ← PURE logic, no DOM, unit-tested
│  │  ├─ gate.js             ← isUnlocked(goalKey, state)
│  │  ├─ offer-parse.js      ← text → {company, role, startDate, salary, currency}
│  │  ├─ plan-half.js        ← 16-week plan generator
│  │  ├─ plan-ebc.js         ← EBC training plan generator
│  │  ├─ score.js            ← daily score /100, weekly score
│  │  ├─ streaks.js
│  │  ├─ progress.js         ← per-goal progress %
│  │  ├─ money.js            ← budgets, savings projections
│  │  └─ diet-guard.js       ← forbidden-food check
│  ├─ ui/
│  │  ├─ components/         ← ring.js, sparkline.js, sealed-card.js, modal.js, toast.js, quicklog.js
│  │  └─ views/              ← dashboard.js, career.js, bike.js, half.js, ebc.js,
│  │                            fitness.js, mind.js, money.js, diet.js, habits.js,
│  │                            review.js, settings.js, offer-drop.js, login.js
│  └─ util/                  ← dates.js (all date math here), format.js, id.js (uuid v4)
├─ supabase/
│  ├─ config.toml
│  ├─ migrations/            ← numbered SQL files, never edited after applied
│  ├─ seed.sql               ← dev-only seed
│  └─ functions/
│     ├─ extract-offer/index.ts
│     └─ health-sync/        ← index.ts, provider clients, pure import planning
├─ tests/
│  ├─ core/*.test.js         ← node --test
│  └─ e2e/                   ← optional Playwright smoke tests
└─ .github/workflows/
   ├─ test.yml               ← run node --test on push
   └─ pages.yml              ← deploy static files to GitHub Pages
```

Keep files under ~400 lines. Split by responsibility when they grow.

---

## 4. Database schema (Postgres / Supabase)

Column and RPC additions made during the build (`edited_at`, `goal_time_s`, `purchased_at_shop`, and others) are listed in `docs/CONTRACTS.md` §1–2, which wins where the two differ.

Every table has these columns unless noted:

```sql
id          uuid primary key default gen_random_uuid(),
user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
created_at  timestamptz not null default now(),
updated_at  timestamptz not null default now(),
deleted_at  timestamptz
```

Plus: an `updated_at` trigger on every table, RLS enabled, and one policy per table: `using (user_id = auth.uid()) with check (user_id = auth.uid())`. Index `(user_id, updated_at)` on every table for delta sync.

IDs are generated **on the client** (uuid v4) so offline-created rows keep their identity after sync.

### 4.1 Core / gate
- `settings` — one row per user: `display_name`, `timezone` (default `America/New_York`), `units` (`km`/`mi`, default `km`), `protein_target_g`, `water_target_ml`, `weekly_app_target`, `weekly_outreach_target`, `manual_unlock` bool default false, `theme_accent`, `monthly_cap` (all spending in a month), `cold_after_days` (default 21).
- `goals` — `key` (unique per user), `title`, `description`, `gated_by_offer` bool, `status` (`sealed` | `active` | `done` | `paused`), `target_date` date, `unlocked_at` timestamptz, `progress_pct` numeric (cached).
- `offers` — `company`, `role`, `start_date` date, `salary_amount` numeric, `salary_period` (`year`|`month`|`hour`), `currency` default `USD`, `letter_path` text (Storage path), `extracted` jsonb (raw extraction output), `extraction_method` (`pdfjs-heuristic`|`ai`|`manual`), `confirmed_at` timestamptz, `revoked_at` timestamptz, `notes`.
- `gate_events` — append-only audit: `event` (`offer_confirmed`|`offer_revoked`|`manual_unlock_on`|`manual_unlock_off`), `offer_id`, `payload` jsonb.

### 4.2 Career
- `companies` — `name`, `website`, `tier` (1–3), `is_humanoid` bool, `notes`. Seed: Humanoid (tier 1), plus a few other humanoid / physical-AI companies as tier 2.
- `applications` — `company_id`, `role`, `link`, `status` (`applied`|`screen`|`interview`|`offer`|`rejected`|`withdrawn`), `applied_on` date, `last_contact_on` date, `next_follow_up_on` date (default applied_on + 7), `notes`.
- `application_events` — `application_id`, `status_from`, `status_to`, `happened_on`, `note`.
- `outreach` — `person`, `company_id`, `channel` (`linkedin`|`email`|`referral`|`event`), `sent_on`, `replied` bool, `follow_up_on`, `notes`.

### 4.3 Bike
- `bikes` — `model`, `brand`, `type`, `price`, `currency`, `pros` text[], `cons` text[], `test_ride_notes`, `rating` 1–5, `link`, `shortlisted` bool.
- `bike_purchase` — `bike_id`, `purchased_on`, `price_paid`, `where`, `notes`. Insert blocked unless gate open (enforced in RPC/trigger, see §5).

### 4.4 Half marathon
- `races` — `name` default `BAA Half Marathon`, `race_date` default first Sunday of Nov 2027 (editable), `goal_time` interval, `kind` (`half`).
- `run_plan_sessions` — `race_id`, `date`, `week_no`, `kind` (`easy`|`long`|`tempo`|`intervals`|`rest`|`cross`|`race`), `target_km`, `target_pace_s_per_km`, `description`, `completed_run_id`.
- `runs` — `date`, `distance_km`, `duration_s`, `pace_s_per_km` (generated column), `effort` 1–10, `kind`, `notes`, `plan_session_id`.

### 4.5 Everest Base Camp
- `treks` — `name` default `Everest Base Camp`, `window_start` default 2027-12-01, `window_end` default 2027-12-31, `planned_start` date, `budget_target`, `currency`.
- `trek_plan_sessions` — `trek_id`, `date`, `week_no`, `kind` (`stairs`|`weighted_hike`|`cardio_base`|`strength`|`back_to_back`|`rest`), `target` jsonb (e.g. `{ "minutes": 60, "pack_kg": 8, "floors": 40 }`), `description`, `completed` bool, `actual` jsonb.
- `checklist_items` — `list` (`gear`|`permits_booking`|`altitude_prep`), `label`, `done` bool, `due_on`, `notes`, `sort`. Seeded with sensible gear, permit/booking, and altitude-prep items.

### 4.6 Fitness
- `workouts` — `date`, `kind` (`gym`|`run`|`walk`|`hike`|`mobility`|`other`), `duration_min`, `notes`.
- `workout_sets` — `workout_id`, `exercise`, `set_no`, `reps`, `weight_kg`, `rpe`.
- `body_metrics` — `date`, `weight_kg`, `waist_cm`, `chest_cm`, `arm_cm`, `thigh_cm`, `resting_hr`.

### 4.6a Health sync
- `workouts`, `sleep_logs` and `body_metrics` carry `source` (`hevy`|`google_health`, null when logged by hand) and `external_id`; `workouts` also `started_at`.
- `step_logs` — `date` unique per user, `steps`, `source`.
- `workouts` also carry what a watch measured: `activity` (the provider's type), `distance_km`, `avg_hr`, `max_hr`, `kcal`, `elevation_m`, `zone_min`. Null when logged by hand.
- `health_days` — `date` unique per user, one row of daily signals from Google Health: distance, floors, climb, active minutes, calories, heart rate zones, HRV, blood oxygen, breathing rate, skin temperature, sleep stages, VO2 max, body fat.
- Imported runs and hikes are matched to the training plans in `js/core/training-match.js`. The match is worked out on reading and never stored, so nothing passes the offer gate.
- `health_connections` — keys and tokens per provider. Server only: no policy, no grant to the client, not in Dexie, never synced or exported.

### 4.7 Mind
- `meditation_sessions` — `date`, `kind` (`morning_meditation`|`evening_cleaning`|`prayer`), `minutes`, `quality` 1–5, `notes`.
- `trainer_sessions` — `date`, `with_whom`, `kind` (`individual`|`group`), `minutes`, `notes`.
- `journal_entries` — `date`, `body` text, `mood` 1–5.
- `sleep_logs` — `date` (wake date), `hours`, `quality` 1–5.

### 4.8 Money
- `categories` — `name`, `kind` (`income`|`expense`), `monthly_budget`, `color`, `sort`. Seed: Rent, Groceries, Eating out, Transport, Subscriptions, Health & fitness, Gear, Learning, Misc; income: Stipend, Salary, Other.
- `transactions` — `date`, `amount` (positive), `category_id`, `kind`, `note`, `account` text.
- `savings_goals` — `key` (`bike`|`ebc`|custom), `title`, `target_amount`, `currency`, `start_funding_on` date (set by confirm_offer to the first payday after start_date), `monthly_contribution`.
- `savings_contributions` — `savings_goal_id`, `date`, `amount`, `note`.

### 4.9 Diet
- `meals` — `date`, `slot` (`breakfast`|`lunch`|`dinner`|`snack`), `description`, `protein_g`, `kcal`, `quick_meal_id`.
- `quick_meals` — `name`, `slot`, `protein_g`, `kcal`, `ingredients` text[], `tags` text[]. **Guarded by the diet trigger (§5.4).**
- `water_logs` — `date`, `ml`.

### 4.10 Habits and reviews
- `habits` — `name`, `icon`, `goal_key` (which goal it feeds), `schedule` (`daily` | `weekdays` | jsonb days), `target_per_day` int default 1, `active` bool, `gated_by_offer` bool default false, `sort`.
- `habit_checks` — `habit_id`, `date`, `count`. Unique `(habit_id, date)`.
- `daily_scores` — `date` unique per user, `score` 0–100, `breakdown` jsonb. Written by the client after computing via `core/score.js`; recomputed on change.
- `weekly_reviews` — `week_start` (Monday) unique per user, `score`, `wins`, `misses`, `next_week`, `completed_at`.

### Migrations
- One SQL file per change in `supabase/migrations/`, named `YYYYMMDDHHMM_description.sql`.
- **Never edit a migration that has been applied.** Write a new one.
- After every schema change, update `js/db/local.js` (Dexie schema version bump) and this section.

---

## 5. The Offer Gate (most important feature)

### 5.1 Gate state
A goal with `gated_by_offer = true` is **open** when any of these is true:
1. A row exists in `offers` with `confirmed_at is not null and revoked_at is null`, or
2. `settings.manual_unlock = true`.

Otherwise it is **sealed**. This logic lives in exactly two places that must agree: `core/gate.js` (client, for instant offline UI) and the SQL function `public.gate_open()` (server, used in triggers). Write a test that asserts they match on the same fixtures.

### 5.2 Sealed behavior
- Sealed module cards on the dashboard render as **sealed cards**: dimmed glass panel, a lock glyph, the goal title, and the line **"Unlocks with your offer."** No progress ring, no data entry.
- Navigating to a sealed module shows a sealed view with the goal, its target date, a short preview of what will start (e.g. "16-week plan, starts automatically"), and a button **"Drop offer letter"** that opens the offer drop flow.
- Sealed goals are excluded from the daily score and weekly score.
- Habits with `gated_by_offer = true` are hidden from Today until the gate opens.
- Inserts into gated tables (`runs`, `run_plan_sessions`, `trek_plan_sessions`, `bike_purchase`, `savings_contributions` for bike/ebc) are rejected by a `before insert` trigger when `gate_open()` is false. The client checks first and never relies on the error for UX.

### 5.3 Offer drop flow (`ui/views/offer-drop.js`)
Reachable from the Career module ("I got the offer" button), from any sealed card, and from the quick-log menu once an application is in `interview` status.

1. **Drop zone.** Full-panel drop target that accepts PDF, PNG, JPG (and a file picker for Android). Max 15 MB.
2. **Upload.** Store the file in Supabase Storage bucket `offer-letters` at `{user_id}/{offer_id}/{original_filename}`. Bucket is private; storage policy restricts to the owner's folder. If offline, keep the file in IndexedDB as a Blob and queue the upload.
3. **Extract.**
   - Default: `pdfjs-dist` reads text in the browser, `core/offer-parse.js` runs heuristics (company name near "offer"/"pleased to", role near "position"/"title", start date, base salary with currency and period). Returns each field with a confidence 0–1.
   - Optional (if `settings` has AI extraction enabled and online): call Edge Function `extract-offer`, which downloads the file from Storage with the user's JWT, sends it to the Anthropic Messages API, and returns strict JSON `{company, role, start_date, salary_amount, salary_period, currency, confidence}`. The Anthropic key is `ANTHROPIC_API_KEY` in Edge Function secrets, never in the client.
   - Images: no OCR in v1 unless AI extraction is enabled; otherwise go straight to manual fields.
4. **Confirm.** Show a form pre-filled with extracted fields; low-confidence fields are highlighted. Sid must click **"Confirm offer"**. Nothing unlocks on extraction alone.
5. **Commit (atomic RPC `confirm_offer`).** In one transaction:
   - insert/update the `offers` row with `confirmed_at = now()`;
   - set the matching application to `offer` (and log an `application_events` row);
   - set every goal with `gated_by_offer = true` to `status = 'active'`, `unlocked_at = now()`;
   - set `savings_goals.start_funding_on` for `bike` and `ebc` to the first payday after `start_date` (assume semi-monthly 15th/last day, editable later);
   - insert a `gate_events` row.
6. **Generate plans (client, then sync).** After the RPC succeeds, run `core/plan-half.js` and `core/plan-ebc.js` and insert their sessions. Generation is idempotent: if sessions already exist for that race/trek, ask before regenerating and never delete logged runs.
7. **Unlock animation.** Sealed cards break their seal one by one (lock glyph splits, panel brightens, ring draws from 0 to its value). ~1.2 s total. With `prefers-reduced-motion`, swap to an instant state change plus a single toast: "Offer confirmed. 3 goals unlocked."
8. **Bike purchase step** becomes available in the Bike module.

### 5.4 Revoke
Settings → "Offer was rescinded" runs RPC `revoke_offer`: sets `revoked_at`, re-seals gated goals (status `sealed`), keeps all logged data, logs a `gate_events` row. Requires typing the company name to confirm.

### 5.5 Manual override
Settings → "Unlock everything without an offer" toggles `settings.manual_unlock`, logs a gate event, and shows a persistent small badge "Manual unlock" in the header while on.

### 5.6 Diet guard trigger
`before insert or update on quick_meals`: reject if `name` or any `ingredients` element matches (case-insensitive) a forbidden list: chicken, beef, mutton, lamb, goat, pork, bacon, ham, veal, venison, turkey, duck, sausage, pepperoni, salami, prosciutto, keema (and the Hindi/Kannada terms Sid might use, e.g. kozhi, gosht). `core/diet-guard.js` holds the same list for the client and runs before any save or suggestion. Logged `meals` are **not** blocked (Sid logs what he actually ate), but quick-add, seeds, and any suggestion must pass the guard.

---

## 6. Plan generators (pure functions, unit-tested)

### 6.1 Half marathon — `plan-half.js`
`generateHalfPlan({ raceDate, startDate, baseWeeklyKm, longRunKm, units })`
- Target 16 weeks counting back from `raceDate`. Week 16 ends on race day.
- If `startDate` (default: day after offer confirmation, or today if manual unlock) leaves fewer than 16 weeks, **compress**: keep the final 3-week taper and the race, drop early base weeks first. If fewer than 8 weeks remain, generate a "finish safely" plan and flag it in the UI.
- If more than 16 weeks remain, fill the gap with base-building weeks (easy runs + 1 long run, no intensity), marked `week_no <= 0`.
- Weekly shape (default 4 run days): Tue easy, Thu tempo or intervals (alternate), Sat long, Sun easy or cross, others rest. Long run builds ~10%/week with a cutback every 4th week, peaking at 18–19 km in week 13, then taper.
- Output: array of `{ date, weekNo, kind, targetKm, targetPaceSPerKm, description }`.

### 6.2 Everest Base Camp — `plan-ebc.js`
`generateEbcPlan({ trekStart, startDate })`
- Count back from `trekStart` (default 2027-12-04 within the window). Phases: base (cardio 3x/week + strength 2x), build (add stairs with a pack, weighted hikes rising from 5 kg to 10–12 kg), peak (back-to-back long days on weekends, 4–6 h), taper (final 2 weeks).
- Boston-friendly sessions: stair climbs (stairwell or stadium stairs), Blue Hills / Middlesex Fells hikes reachable by transit, treadmill incline as fallback. No car assumed.
- Coordinate with the half marathon: in weeks where both plans have a long session on the same day, shift the trek session to the other weekend day. Write a test for this.

### 6.3 Shared rules
- All date math in `util/dates.js`, in Sid's timezone, using plain `Date` + ISO date strings (`YYYY-MM-DD`) for days. No library.
- Plans are regenerated only on explicit action; editing a race date asks "Regenerate future sessions?" and only replaces sessions after today that have no logged run.

---

## 7. Modules (UI)

Every module view has: a header with the goal's progress ring, a primary action, recent entries, and a simple chart where useful. Empty states tell Sid what to do next, in plain words.

1. **Dashboard (home)** — today's date; daily score /100 with breakdown on tap; Today's habits (tap to check); today's training session (run/trek/gym) if unlocked; next career action (overdue follow-ups first, then weekly target gap); streaks; six goal rings (sealed goals as sealed cards); a Sunday banner opening the Weekly Review.
2. **Career** — pipeline as a board on desktop (columns by status) and a filterable list on phone; add/edit application; follow-up reminders (badge + dashboard item when `next_follow_up_on <= today` and status in applied/screen/interview); weekly targets vs actual for applications and outreach; outreach log; the **"I got the offer"** button.
3. **Bike** — research board of cards; comparison table of shortlisted bikes (price, type, rating, pros/cons count); savings bar for the bike goal; **Buy step** (sealed until gate open) recording the purchase and completing the goal.
4. **Half Marathon** — race card (editable date, goal time); this week's plan; calendar of sessions with status; log run (distance, time → auto pace, effort, notes, link to planned session); weekly mileage chart (planned vs actual).
5. **Everest Base Camp** — trek window and countdown; training plan by week; gear, permits/booking, altitude-prep checklists with progress; budget vs savings; notes.
6. **Fitness** — holographic body map of muscles trained by week and month (more solid = more sets), with the distribution over the body; gym log (exercise, sets, reps, weight) with "repeat last workout"; bodyweight and measurements with sparkline; weekly workout count chart; simple PRs per exercise.
7. **Mind** — meditation log (morning, evening cleaning, prayer; minutes; quality 1–5); trainer sessions; journal; sleep hours; mood. Weekly minutes chart and consistency streak.
8. **Money** — transactions by category; monthly budget per category with progress bars; Bike and EBC savings goals with projected completion date; monthly summary chart (income vs expense, by category). Import CSV (date, amount, category, note) for bank exports.
9. **Diet** — today's meals by slot; protein progress vs target; water; quick-add chips from `quick_meals` (all diet-guarded). Typing a meal fills in protein and calories from the built-in food list (`js/core/food.js`, offline); typed numbers win, and a corrected meal keeps its numbers next time. Seed quick meals: masala omelette, boiled eggs, egg bhurji with roti, paneer bhurji, dal + rice, Greek yogurt with fruit, sprouts salad, tuna sandwich, grilled salmon with rice, shrimp stir-fry, protein shake, peanut butter toast.
10. **Habits** — create/edit/reorder habits; streaks; GitHub-style calendar heatmap per habit and overall.
11. **Weekly Review** — available Sunday (and any time after): auto weekly score, then three prompts: Wins, Misses, Next week. Saved to `weekly_reviews`.
12. **Settings** — account (sign in/out), sync status and "Sync now", targets, units, gate controls (manual unlock, revoke offer), AI extraction toggle, Export JSON / Import JSON, reset local cache.

**Quick-log button**: always visible (floating on phone, header on desktop). Opens a sheet: run, workout, meditation, meal, water, expense, habit check, application. Sealed items are hidden.

### Seed data (first sign-in)
Create `settings`, the six `goals` with `GATE_DEFAULTS`, the race and trek with default dates, savings goals (Bike, EBC — targets editable, defaults blank with a prompt), categories, quick meals, checklist items, target companies, and these habits:
- Morning meditation (`fitness_mind`, not gated)
- Evening cleaning (`fitness_mind`, not gated)
- 2 applications or outreach messages (`career`, not gated)
- LeetCode / robotics practice 45 min (`career`, not gated)
- Protein target hit (`life_admin`, not gated)
- 3 L water (`life_admin`, not gated)
- Log expenses (`life_admin`, not gated)
- Sleep 7+ h (`fitness_mind`, not gated)

---

## 8. Scoring (`core/score.js`)

Daily score out of 100, computed only from **active** goals, then renormalized so the score is still out of 100 when goals are sealed:

| Component | Weight | Full marks when |
|---|---|---|
| Habits | 35 | all scheduled, visible habits done |
| Training | 20 | planned session done (or any workout on a non-plan day); rest day = full marks |
| Career | 20 | daily share of weekly application + outreach target met |
| Mind | 15 | morning meditation + evening cleaning logged |
| Nutrition | 10 | protein target and water target met |

While sealed, only Career and the ungated habits count, renormalized to 100.

Weekly score = mean of daily scores Mon–Sun, plus +5 for a completed review (cap 100).

Goal progress (`core/progress.js`):
- Career: 0 applied → 10, any screen → 30, interview → 60, offer confirmed → 100.
- Bike: research ≥3 bikes 20%, shortlist ≥2 30%, savings % up to 40%, purchase 10%.
- Half: share of planned sessions completed (to 90%), race logged 100%.
- EBC: 50% training completion + 25% checklists + 25% savings.
- Fitness & mind: rolling 4-week adherence to workouts (3/week) and meditation (daily).
- Life admin: rolling 4-week share of days with expenses logged, protein hit, habits ≥ 80%.

---

## 9. Sync engine (`db/sync.js`)

- **Auth first.** No anonymous use. (On `localhost` with the local stack, the app signs in as `OWNER_EMAIL` by itself.) On first open with no session, show the login view (password, or an emailed link). After login, pull everything, then seed if `settings` is empty.
- **Outbox.** Each local write appends `{table, id, op: 'upsert'|'delete', row, queued_at}`. A flusher pushes in batches (`upsert` with `onConflict: 'id'`), debounced 1.5 s after the last write and immediately on `online`, `visibilitychange → visible`, and app start.
- **Pull.** Per table, keep `last_pulled_at`. Fetch rows with `updated_at > last_pulled_at` (include soft-deleted). Merge: keep whichever copy has the higher `updated_at`; never overwrite a row that is still in the outbox with an older remote copy.
- **Realtime (optional, phase 7).** Subscribe to postgres changes for the user's rows so the phone updates when the laptop writes.
- **Status indicator** in the header: `Synced` / `Syncing…` / `Offline — N changes queued` / `Sync error` (tap for detail and retry). Use text plus a shape, not color alone.
- **Server time.** `updated_at` is set by the DB trigger on write. Locally, set `updated_at = new Date().toISOString()` and let the server value replace it on the next pull.
- **Export JSON**: dump all local tables + schema version into one file. **Import JSON**: validate version, preview counts, then upsert through the normal outbox.

---

## 10. Design system

Direction from the brief: dark, premium, "mission control for a humanoid robot." Glass panels, cyan and electric violet accents, HUD feel, Inter or Space Grotesk, big numerals, rings and sparklines. Make it feel like a robot's telemetry console rather than a generic dark SaaS dashboard.

### Tokens (`css/tokens.css`)
```css
:root {
  --bg-0: #05070A;        /* true deep black-blue, page */
  --bg-1: #0C1016;        /* graphite base panels */
  --bg-2: #141A22;        /* raised panels */
  --glass: rgba(22, 30, 40, 0.55);
  --line: rgba(140, 170, 200, 0.14);
  --text-1: #E8EEF5;
  --text-2: #9AA8B8;
  --cyan: #2EE6FF;
  --violet: #8B5CFF;
  --ok: #3DDC97;
  --warn: #FFB547;
  --danger: #FF5C7A;
  --sealed: #3A4452;
  --font-display: "Space Grotesk", system-ui, sans-serif;
  --font-body: "Inter", system-ui, sans-serif;
  --radius-panel: 18px;
  --radius-control: 10px;
  --ease: cubic-bezier(.2,.8,.2,1);
}
```
Only dark theme in v1, but keep every color in tokens so a light theme can be added.

### Principles
- **Telemetry, not cards.** The signature element is the goal ring cluster on the dashboard: six concentric-feeling rings with thin tick marks like a gauge. Spend visual boldness there; keep everything else quiet.
- Space Grotesk for numerals and headings (large, tight tracking for metrics); Inter for body and forms. Sentence case everywhere. No all-caps eyebrow labels on every section.
- Accents are used for state, not decoration: cyan = progress/active, violet = mind/meditation and the offer event, amber = due/overdue, red = errors only.
- Glass panels: `backdrop-filter: blur(14px)` with a solid fallback when unsupported or when the user prefers reduced transparency.
- Vary hierarchy: not every panel gets the same radius, border, and shadow.
- Motion answers actions (check a habit, log a run, unlock). No looping ambient animations. Wrap all animations in `@media (prefers-reduced-motion: no-preference)`.
- Contrast: body text ≥ 4.5:1 on its background; check `--text-2` on `--glass`.
- Visible focus ring (cyan, 2 px offset) on every interactive element.

### Layout
- **Phone (< 900 px):** bottom tab bar with 5 slots: Today, Career, Train (Half + EBC + Fitness), Mind, More (Money, Diet, Habits, Bike, Settings). Floating quick-log button above the tab bar, clear of the system gesture area (`env(safe-area-inset-bottom)`).
- **Desktop (≥ 900 px):** left sidebar with all modules, main content max-width ~1200 px, dashboard in a 12-column grid.
- Touch targets ≥ 44 px. Forms use native inputs (`type=date`, `inputmode=decimal`) for Android keyboards.

### Copy
Plain, active, specific. Buttons say what happens: "Log run", "Confirm offer", "Check in". Empty states give the next action: "No runs yet. Log your first run or open this week's plan."

---

## 11. PWA, deployment, and setup (put these steps in README.md)

### PWA
- `manifest.webmanifest`: name "Athlete OS", short_name "Athlete OS", `display: standalone`, `background_color: #05070A`, `theme_color: #05070A`, `start_url: "./"`, `scope: "./"`, icons 192, 512, maskable 512.
- `sw.js`: precache the app shell (HTML, CSS, JS, icons) with a versioned cache name; network-first for Supabase API calls (never cache them in the SW — IndexedDB handles data); stale-while-revalidate for CDN scripts and fonts; offline fallback `offline.html`. Bump `CACHE_VERSION` on every release.
- All paths relative so the site works under `https://<user>.github.io/athlete-os/`.

### Setup steps to document for Sid
1. Create a Supabase project (free tier). Copy Project URL and anon key into `js/config.js`.
2. Install Supabase CLI, `supabase link`, `supabase db push --remote` to apply migrations.
3. Auth → enable Email (magic link). Set Site URL and Redirect URL to the GitHub Pages URL (and `http://localhost:5173` for dev). After signing in once, **disable new signups**.
4. Storage: migration creates the private `offer-letters` bucket and owner-only policies; verify in the dashboard.
5. Optional AI extraction: `supabase secrets set ANTHROPIC_API_KEY=...`, then `supabase functions deploy extract-offer`.
6. Create the GitHub repo, push, enable Pages via GitHub Actions (`pages.yml`).
7. On Android: open the Pages URL in Chrome → menu → "Add to Home screen" / "Install app". Sign in with the same email.
8. Local dev: `python3 -m http.server 5173` from repo root (or `npx serve`). Optional local DB: `supabase start` (needs Docker).

---

## 12. Build phases (work in this order; finish each before starting the next)

At the end of each phase: run tests, update `docs/DECISIONS.md` with anything decided, and give Sid a short summary plus how to see it working.

| Phase | Scope | Done when |
|---|---|---|
| 0 | Scaffold repo layout, `docs/BRIEF.md`, tokens.css, empty views, hash router, `node --test` wired, CI test workflow | `index.html` loads, routes switch, `node --test` passes |
| 1 | Supabase migrations: all tables, triggers, RLS, `gate_open()`, `confirm_offer`, `revoke_offer`, diet guard, storage bucket + policies, seed function `seed_user()` | `supabase db push` clean; SQL tests (or a checklist) prove another user cannot read Sid's rows and gated inserts fail when sealed |
| 2 | Auth (magic link), Dexie schema, `repo.js`, sync engine with outbox + delta pull + status indicator, Export/Import JSON | Create a row offline, reconnect, see it in Supabase; edit on two browsers and LWW resolves correctly |
| 3 | App shell + design system: sidebar/tab bar, quick-log sheet, ring, sparkline, sealed card, modal, toast | Looks right at 360 px and 1440 px; keyboard navigable; reduced motion respected |
| 4 | Career module + **Offer Gate end to end**: drop zone, upload, pdf.js extraction, confirm form, RPC, unlock animation, revoke, manual override | Dropping a sample PDF offer unlocks all gated goals and the dashboard updates on both devices |
| 5 | Half marathon + EBC + Bike modules, plan generators with tests | Plans generate correctly for 20, 16, 10, and 6 weeks out; no same-day long-session clash |
| 6 | Fitness, Mind, Money, Diet, Habits modules | Each logs, edits, deletes, charts, and syncs |
| 7 | Dashboard, daily/weekly score, weekly review, progress rings, realtime sync | Score matches `score.js` tests; Sunday review works |
| 8 | PWA (manifest, icons, SW, offline), Pages deploy workflow, README setup steps, optional `extract-offer` Edge Function | Lighthouse PWA installable on Android; works in airplane mode; README lets Sid deploy from scratch |

Pinned versions: supabase-js `2.120.0`, dexie `4.4.7`, chart.js `4.6.3`, pdfjs-dist `6.5.438`.

---

## 13. Testing

- `tests/core/*.test.js` with Node's built-in `node --test` and `node:assert`. No test framework install.
- Must-have tests: `gate.js` (all combos of offer/revoke/manual), `offer-parse.js` (at least 5 sample offer-letter texts incl. annual vs hourly salary, different date formats), `plan-half.js` (lengths, taper, compression, long-run cap), `plan-ebc.js` (phases, clash avoidance), `score.js` (renormalization when sealed), `streaks.js` (gaps, timezone edges around midnight and DST), `diet-guard.js` (blocks forbidden items, allows eggs/fish/shrimp/paneer).
- Before claiming a phase is done, run the tests and paste the summary line.

---

## 14. Working rules for Claude Code

- Read this file, then `docs/DECISIONS.md` and `docs/CONTRACTS.md`, at the start of each session.
- Do the work phase by phase (§12). Don't jump ahead to polish before the gate and sync work.
- Keep pure logic in `js/core/` with no DOM or network access so it stays testable.
- The UI talks to data only through `db/repo.js`.
- No new dependencies, frameworks, or build tools without asking Sid first.
- No placeholder code, `TODO` stubs, or fake data in shipped files (seed data is fine and lives in `config.js` / `seed_user()`).
- Never write secrets to the repo. If you need one, tell Sid which command to run.
- Never suggest or seed chicken, red meat, or pork anywhere: seeds, quick meals, examples, test fixtures for "allowed" foods.
- Schema changes = new migration + Dexie version bump + update §4.
- When unsure about a product decision, pick the option that matches the brief, note it in `docs/DECISIONS.md`, and mention it in your summary.

---

## 15. Version 2 ideas (do not build now)
- Strava import. (Hevy and Google Health are built: docs/HEALTH.md.)
- Push notifications for follow-ups and training (Web Push via an Edge Function).
- AI weekly review summary and next-week plan from the logs.
- Acclimatization day planner for the actual EBC itinerary.
- Interview prep tracker per company (topics, mock interviews, take-homes).
- Light theme and a watch-face style "today" widget.
