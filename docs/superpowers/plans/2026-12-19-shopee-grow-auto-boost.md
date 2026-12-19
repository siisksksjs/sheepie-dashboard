# Auto boost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (chosen: native, inline, as for earlier stages).

**Goal:** Boost the three single listings on Shopee every 4 hours, from one hourly run.

**Architecture:** Same shape as daily flash sales: a pure rule in `lib/grow/boost.ts`, a Shopee client limited to two endpoints, a store over two tables, an hourly run called by pg_cron through a secret-checked route, a switch as a server action, a Grow section on the Listings tab, and a line in the 08:00 email.

**Tech Stack:** Next.js route handlers and server actions, Supabase (RLS, pg_cron), vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-shopee-grow-auto-boost-design.md`

## Global Constraints

- Listings: 40426532493 (earplug), 55952823103 (eye mask), 25697801158 (pillow). No others can be chosen.
- Endpoints: `/api/v2/product/boost_item` and `/api/v2/product/get_boosted_list` only.
- Schedule: `5 * * * *`. Wait for a cool-down only when it ends within 120 seconds, plus 5 seconds.
- Never refresh the Shopee token (use `connectShopee`).
- Signed-in users only read the tables; the service role writes.

## Review Focus

- Shopee answers `error_boost_item_all_failed` as an error, not a list: every due listing must be noted as refused with Shopee's words, and the run is failed.
- A listing boosted by hand in Seller Centre shows in the boosted list: it is not boosted again.
- Switched off between the read and the boost: nothing is boosted.
- The 5-listing limit reached by hand boosts: Shopee refuses; the reason shows in Grow.
- An answer that lists neither success nor failure for a listing: noted as not confirmed, not as boosted.

---

### Task 1: Rule and client

**Files:** Create `lib/grow/boost.ts`, `lib/grow/boost.test.ts`, `lib/shopee/boost/client.ts`, `lib/shopee/boost/client.test.ts`.

**Produces:**
- `SINGLE_LISTINGS: readonly number[]`, `BOOST_MS = 4h`, `WAIT_LIMIT_MS = 120_000`, `WAIT_MARGIN_MS = 5_000`.
- `planBoost(chosen: number[], boosted: Boosted[]): { now: number[]; waitMs: number }` where `Boosted = { itemId: number; coolDownSeconds: number }`. `now` lists the chosen listings not boosted or whose cool-down ends within the limit; `waitMs` is the longest such cool-down plus the margin, or 0.
- `createBoostClient(shopee, auth)` with `boosted(): Promise<Boosted[]>` and `boost(itemIds): Promise<{ boosted: number[]; refused: { itemId: number; reason: string }[] }>`. An all-failed error becomes every listing refused with Shopee's words. Any other path throws.

Tests: due/not due/waited cases; endpoint allow-list; failure_list and success_list parsing; all-failed error; listing missing from both lists is refused as "Shopee did not confirm the boost."

### Task 2: Tables, store, run, route, switch

**Files:** `supabase/migrations/20261219000100_add_shopee_boost.sql`, `supabase/migrations/20261219000200_schedule_shopee_boost.sql`, `lib/shopee/boost/store.ts` (+ test), `run.ts` (+ test), `switch.ts` (+ test), `deps.ts`, `app/api/shopee/boost/route.ts` (+ test), `lib/actions/boost.ts`.

- Tables: `shopee_boost_settings` (one row: enabled false, item_ids the three listings, updated_at, updated_by); `shopee_boost_runs` (id, started_at, finished_at, status ok/failed/off, boosted BIGINT[], refused JSONB array, message).
- `runBoost(deps: { store, now, connect, sleep })` → `{ status, boosted, refused, message? }`. Off → "off" with no Shopee call. Not connected → failed. Read, plan, wait, check the switch again, boost. Refused any due listing → failed.
- Switch: `{ enabled: boolean; itemIds: number[] }`, ids from `SINGLE_LISTINGS`, no duplicates, at least one when on.
- Route: same secret check as flash sales; `maxDuration` 300.

### Task 3: Grow and email

**Files:** `lib/grow/boost-query.ts` (+ test), `components/grow/boost-section.tsx`, `components/grow/boost-switch.tsx`, `lib/grow/queries.ts`, `components/grow/listings-tab.tsx`, `lib/grow/alerts.ts` (+ test).

- Per listing: name (from the listing rows), chosen, last boosted (latest run that boosted it, from the last 48 runs), next boost (+4 h), last refusal after that.
- Email: after 3 failed runs in a row, one "reads" line per day with the last message.
