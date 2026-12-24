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
