# Decisions

Append-only log. Newest at the bottom.

## 2026-12-24: Initial build

- **Dependency pins** (each at least 14 days old today): supabase-js 2.120.0, dexie 4.4.7, chart.js 4.6.3, pdfjs-dist 6.5.438.
- **`edited_at` column added** so last-write-wins compares when Sid edited, not when the row reached the server. See CONTRACTS.md §1.1.
- **Deterministic IDs for natural-key rows**, a departure from "uuid v4 everywhere". Two devices checking the same habit offline would otherwise violate the unique index and block sync. CONTRACTS.md §1.2.
- **`seed_user(p_seed)` takes its data from `js/config.js`**, so seeds live in one place.
- **Offer confirm/revoke are queued RPC barriers** in the outbox, so they work offline and stay ahead of the gated rows they permit.
- **`compute_daily_score()` is not built.** §2 lists it, but §4.10 and §8 make the client the author of the score; two implementations would drift.
- **`races.goal_time_s` and `bike_purchase.purchased_at_shop`** replace an interval column and a reserved word.
- **`package.json` exists only to declare `"type": "module"`** and the test script. It has no dependencies.
- **`docs/BRIEF.md` is missing.** The original brief was not supplied with CLAUDE.md, so it was not reconstructed. Paste it in when convenient.
- **Training-plan session IDs are deterministic** per plan and day, so two devices generating the same plan produce one plan.
- **Regenerating a plan** continues the original progression only when at least half of past sessions were done; otherwise it restarts from tomorrow.
- **Any run logged on race day** completes the half marathon goal.
- **Opening the gate leaves paused goals paused.** Sealing re-seals active and paused goals; done goals never change.
- **Trek and race overlap** on the default dates (trek Oct 15, race Nov 7, 2027). The app warns; the dates are Sid's to choose.
- **Career leaves the daily score once an offer is confirmed**, since there is no application target left to meet.
- **Two planned sessions in one day:** training needs both for full marks.
- **Unlocking does not rewrite earlier days' scores.** They stand as scored at the time.
- **Runs count as workouts** in fitness and mind progress.
- **Seeded habits tick themselves** when the matching log is saved here (`core/auto-habits.js`). They are never unticked automatically, and changes arriving from another device do not tick.
- **Changing an earlier day rescores that day.** A late application or message rescores the rest of its week as well.
- **Today counts down to the trek's start**, as the Everest page does, not to the end of the trek window.
- **`OWNER_EMAIL` in `js/config.js`** fills in the sign-in page on every device, at Sid's request. It stays editable and does not restrict who can sign in; turning off new sign-ups does that.
- **No sign-in on localhost with the local stack**, at Sid's request: the app signs in as `OWNER_EMAIL` with a local-only password. The hosted site keeps the emailed link, once per device, because its address is public and the data includes salary and journal entries.
- **The trek is in December 2027** (Sid's decision): window Dec 1–31, start Dec 4. This replaces the October default and removes the overlap with the race.
- **Humanoid's site is thehumanoid.ai.** humanoid.ai is a domain for sale, so CLAUDE.md was corrected.
- **`127.0.0.1` always uses the local stack; `localhost` uses the hosted project** now that `js/config.js` names one. End-to-end tests run on 127.0.0.1, so they cannot reach real data.
- **Password sign-in is the main way in**, at Sid's request, because Supabase's built-in email allows only a few messages an hour. The emailed link stays as the first sign-in and the fallback. This replaces magic-link-only from CLAUDE.md §2 and §9.
- **Only the bike, the half marathon and Everest wait for the offer** (Sid's decision, 2026-12-24). Money, diet, habits, fitness and mind are daily life and are open from day one.
- **`settings.monthly_cap`** limits all spending in a month; category budgets sit under it.
- **Career shows conversion, not only volume** (2026-12-24): furthest stage reached, replies by kind of company, and live conversations. No percentage is shown for fewer than 10 applications. An interview without a screen counts as having passed the screen.
- **Cold applications:** no contact for more than `settings.cold_after_days` (21) and no follow-up planned. Derived, never stored: a cold application keeps its status, stops asking for follow-ups, and comes back when something happens. Closing it is Sid's click: "They said no" (rejected) or "No reply" (withdrawn, not a reply).
- **`goals.progress_pct` is saved when a page shows the goal** and the stored number differs.
- **Revoking an offer reseals only the gated goals**; Mind and the other daily goals stay open.
- **Hevy and Google Health sync through one Edge Function, `health-sync`** (Sid's request, 2026-12-24). Keys are pasted once in Settings, stored in `health_connections`, and never sent back to the app. Health Connect is on-device only, so its data arrives through the Google Health app and Google's cloud API.
- **`verify_jwt` is off for `health-sync`** because Google's redirect carries no sign-in. The function checks the caller of every POST with the Auth server, and the redirect is tied to a single-use state that lasts 10 minutes.
- **What wins on import:** Sid's edits and deletions, then Hevy, then Google. An import that repeats a hand-logged entry of the same day and kind is skipped.
- **Imports do not tick habits**, and Google walks under 30 minutes are not workouts.
- **`privacy.html` is a public page** because Google requires a privacy policy before an OAuth app can leave Testing. Update it when the app reads or shares something new. It is not part of the offline app.
- **The Fitness page is built around a holographic body** (Sid's request, 2026-12-24). `assets/body.bin` is generated by `tools/build-body.mjs` from shapes in `tools/body-shapes.mjs` and drawn with WebGL 2 directly, so there is no new dependency. It draws only when something changes; there is no idle spin.
- **Muscle load** (`core/muscles.js`): exercise names map to muscles by rule. A set counts 1 for the muscles it is for and 0.5 for helpers. A muscle is fully solid at 12 sets a week, scaled for a month. Exercises no rule covers are named on the page instead of being dropped silently.
- **Walks count as workouts** (Sid's decision, 2026-12-24). They have no sets, so they are not on the body map.
- **Screen sizes** (Sid's request, 2026-12-24): checked from 320 px phones to 1920 px screens, upright and sideways. A phone on its side gets the tabs as a rail on the left edge. Newer built-ins that phones from before 2024 lack, such as `Map.groupBy`, are not used in the browser.

## 2026-12-24: calories and protein from a typed meal
- `js/core/food.js` holds about 250 foods (USDA-typical values, averages for mixed dishes) and reads amounts from plain words. Free, private and offline; no food API and no AI key.
- Order: a number Sid typed, then the numbers of the same meal logged before or saved as a quick meal, then the estimate. Words it does not know are named and left out of the total, never guessed.
- The list itself passes the diet guard, by test.

## 2026-12-24: editorial athletic look
- New look on the same structure: true black page, warm white type, hairlines instead of glass panels, small radii, one volt accent (`--cyan` now holds volt #D4FF3A) and signal orange for the offer (`--violet` now holds #FF5B1F). Token names kept so every view picks it up.
- Type: Archivo variable (condensed, heavy) for headings and numbers, JetBrains Mono for small uppercase labels, Inter stays for body. All self-hosted under the existing CSP. Space Grotesk removed.
- `css/theme.css` loads last and holds the look; the other files keep layout. Sealed dial rings are a single hairline so the live gauge reads first. Service worker cache bumped to v2.
