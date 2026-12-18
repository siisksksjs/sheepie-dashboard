# Daily Shop Flash Sales Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every hour, book every shop flash sale slot of the next 36 hours with the four "Single" options at Rp100 below their price without a flash sale, stock 1, and show it in Grow with a switch.

**Architecture:** Pure rules in `lib/grow/flash-sales.ts` (which options, which price, which slots, what needs fixing). A Shopee client with its own allowlist in `lib/shopee/flash-sales/`, an hourly runner, a store, a route called by pg_cron. Grow reads the tables; a server action flips the switch.

**Tech Stack:** Next.js 16, TypeScript, Supabase (RLS, pg_cron, pg_net), vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-shopee-grow-stage-3-flash-sales-design.md`

## Global Constraints

- Only the 15-minute order sync refreshes the Shopee token; the hourly job uses `connectShopee` and stops when it returns null.
- Writes to Shopee only through the flash sale client's allowlist; `lib/shopee/insights` stays read-only and is used only for reading prices and discounts.
- Defaults: `offAmount` 100, `stock` 1, purchase limit 1, horizon 36 h, slot lead 10 min, rebook cut-off 10 min, results window 14 days, "failed three times in a row" for the email.
- Options: last part of the Shopee option name (after the last comma, trimmed, case-insensitive) is exactly `Single`, and the option is not a kit (`OfferModel.isKit`) and `packs === 1`.
- Sessions made in Seller Centre (on Shopee, not in `shopee_flash_sales`, and not in a slot the dashboard noted) are never changed.
- Times shown to the user are Jakarta time; copy is plain English in the style of the other Offers sections.
- Every migration goes to production only with the user's yes: tables first, code second, schedule third.

## Review Focus

1. Shopee's `current_price` during the dashboard's own running session is the flash price: the base price must never come from it (test in Task 2: base ignores current price).
2. A lost answer to `create_shop_flash_sale`: the next run must adopt the session in that slot, not skip the slot or make a second (test in Task 5).
3. A price lowered by the user after booking: an upcoming session is deleted and rebooked; a running one has the option switched off (tests in Task 5).
4. Switch off while a session is running: upcoming deleted, running switched off, Seller Centre sessions untouched (test in Task 6).
5. An add request accepted with `failed_items`: those options are "refused" with Shopee's `err_msg`, the others stay on (test in Task 5).

---

### Task 1: Tables

**Files:**
- Create: `supabase/migrations/20261218000100_add_shopee_flash_sales.sql`
- Modify: `lib/shopee/insights/migrations-contract.test.ts` (or the nearest migrations contract test) to cover the new tables' RLS and grants

**Interfaces — Produces:**
- `shopee_flash_settings` (one row, `id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id)`): `enabled BOOLEAN NOT NULL DEFAULT false`, `model_ids BIGINT[] NOT NULL DEFAULT '{307549315765,292953005422,292953005431,435804255043}'`, `off_amount INTEGER NOT NULL DEFAULT 100 CHECK (off_amount BETWEEN 1 AND 100000)`, `stock INTEGER NOT NULL DEFAULT 1 CHECK (stock BETWEEN 1 AND 350)`, `updated_at`, `updated_by TEXT`.
- `shopee_flash_sales`: `timeslot_id BIGINT PRIMARY KEY`, `flash_sale_id BIGINT UNIQUE`, `start_at`, `end_at`, `state TEXT CHECK (state IN ('booking','booked','removed','failed'))`, `items JSONB NOT NULL DEFAULT '[]'` (`FlashItem[]`, Task 2), `clicks INTEGER`, `reminders INTEGER`, `message TEXT`, `created_at`, `updated_at`.
- `shopee_flash_runs`: `id BIGSERIAL`, `started_at`, `finished_at`, `status TEXT CHECK (status IN ('ok','failed','off'))`, `message TEXT`.
- All three: RLS on, REVOKE ALL from PUBLIC/anon/authenticated, ALL to service_role, SELECT to authenticated with a read policy — the same block as `20261217000200_add_shopee_bundles.sql`.

- [ ] Step 1: extend the contract test to expect the three tables with RLS, read-only for signed-in users; run it, see it fail.
- [ ] Step 2: write the migration; run the contract test, see it pass.
- [ ] Step 3: commit `feat: tables for daily flash sales`.

### Task 2: The rules

**Files:** Create `lib/grow/flash-sales.ts`, `lib/grow/flash-sales.test.ts`

**Interfaces — Produces:**
```ts
export type FlashSettings = { enabled: boolean; modelIds: number[]; offAmount: number; stock: number }
export const DEFAULT_FLASH: FlashSettings
export type Slot = { timeslotId: number; start: Date; end: Date }
export type FlashItem = {
  itemId: number; modelId: number; label: string
  basePrice: number; flashPrice: number; stock: number
  result: "on" | "refused" | "left_out" | "switched_off"
  reason: string | null
  /** Flash stock left, read once after the session ends; 0 means the piece sold. */
  left: number | null
}
export function isSingle(optionName: string): boolean
/** Lowest price during the slot without a flash sale: a discount overlapping the slot, else the original price. */
export function basePrice(model: { itemId: number; modelId: number; originalPrice: number }, discounts: Discount[], slot: Slot): number
export function planItems(input: {
  models: (OfferModel & { originalPrice: number; optionName: string })[]
  discounts: Discount[]; settings: FlashSettings; minDiscountPercent: number; slot: Slot
}): FlashItem[]   // every chosen option, result "on" or "left_out" with a reason
export function slotsToBook(slots: Slot[], known: { timeslotId: number; state: string }[], now: Date): Slot[]
/** Options of an upcoming or running session whose flash price is no longer `base - offAmount`. */
export function stalePrices(items: FlashItem[], fresh: FlashItem[]): FlashItem[]
```
(`Discount` from `lib/shopee/insights/client.ts`, `OfferModel` from `lib/grow/offers.ts`.)

Reasons (exact copy): `"No stock on Shopee."`, `"The product cost is missing, so it could lose money."`, `"Below its lowest safe price of Rp X."` (formatCurrency), `"No discount promotion runs, so Rp100 off is less than Shopee's 5%."` (percent and amount from inputs), `"Not on Shopee any more."`.

- [ ] Step 1: tests:
  - `isSingle`: `"Single"`, `"Apricot,Single"`, `" blue , single "` true; `"Bundle of 2"`, `"Silence Darkness Kit"`, `"Apricot,Bundle of  4"` false.
  - `basePrice`: discount 88000 overlapping the slot → 88000 even when the model's current price is 87900; discount ending before the slot → original 108000; two overlapping discounts → the lower.
  - `planItems` with earplug (original 108000, discount 88000, stock 187, safe.withAds 46000): `{ flashPrice: 87900, basePrice: 88000, stock: 1, result: "on" }`; stock 0 → left out "No stock on Shopee."; `cost: null` → left out; `safe.withAds: null, safe.asExtra: 14000` → on; no discount (base 108000, flash 107900, 0.09% < 5%) → left out with the 5% reason; an option not in `settings.modelIds` → not in the result; a model id in settings missing from `models` → left out "Not on Shopee any more." with label `Option <id>`.
  - `slotsToBook` at now: slot starting in 9 min → no; in 11 min → yes; in 37 h → no; a slot known as `booked` or `booking` → no; known as `failed` → yes.
  - `stalePrices`: base changed 88000 → 79000 makes the earplug stale; unchanged → empty; items not "on" are ignored.
- [ ] Step 2: run `npx vitest run lib/grow/flash-sales.test.ts`, expect failures (module missing).
- [ ] Step 3: implement. The 5% check: `flashPrice <= originalPrice * (1 - minDiscountPercent / 100)`. The safe price: `safe.withAds ?? safe.asExtra`; null only when the cost is missing.
- [ ] Step 4: run, all pass. Commit `feat: rules for daily flash sales`.

### Task 3: Shopee client

**Files:** Create `lib/shopee/flash-sales/client.ts`, `client.test.ts`

**Interfaces — Produces:**
```ts
export const FLASH_PATHS: ReadonlySet<string>  // the 9 shop_flash_sale names below, nothing else
export function createFlashClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth): {
  slots(from: Date, to: Date): Promise<Slot[]>                           // get_time_slot_id
  minDiscountPercent(): Promise<number>                                 // get_item_criteria, largest min_discount over criteria whose pair has categories; -1 → 0
  create(timeslotId: number): Promise<number>                           // create_shop_flash_sale → flash_sale_id
  add(flashSaleId: number, items: FlashItem[]): Promise<{ modelId: number; reason: string }[]> // add_shop_flash_sale_items, failed_items → err_msg (or first unqualified_msg)
  read(flashSaleId: number): Promise<{ modelId: number; price: number; stock: number; on: boolean; reason: string | null }[]> // get_shop_flash_sale_items, models[], paged by 100
  list(from: Date, to: Date): Promise<{ flashSaleId: number; timeslotId: number; start: Date; end: Date; status: number; type: number; clicks: number; reminders: number }[]> // get_shop_flash_sale_list type 0, paged
  remove(flashSaleId: number): Promise<void>                            // delete_shop_flash_sale
  switchOff(flashSaleId: number): Promise<void>                         // update_shop_flash_sale status 2
  switchOffItems(flashSaleId: number, items: { itemId: number; modelId: number }[]): Promise<void> // update_shop_flash_sale_items, models status 0
}
```
Body of `add`: grouped by `itemId`, `purchase_limit: 1`, `models: [{ model_id, input_promo_price: flashPrice, stock }]`, only items with `result: "on"`.

- [ ] Step 1: tests, in the style of `lib/shopee/bundles/client.test.ts` (a fake `request` recording calls): only `FLASH_PATHS` reachable and `product/*` refused; `add` sends one entry per listing with both eye mask options under item 55952823103; a `failed_items` answer becomes `[{ modelId, reason: "err_msg" }]`; `read` maps `status 1` to `on: true` and keeps `reject_reason`; `list` pages until fewer than 100; `slots` converts seconds.
- [ ] Step 2: run, fail. Step 3: implement. Step 4: run, pass. Commit `feat: Shopee client for shop flash sales`.

### Task 4: Store

**Files:** Create `lib/shopee/flash-sales/store.ts`, `store.test.ts`

**Interfaces — Produces:**
```ts
export type SavedSession = { timeslotId: number; flashSaleId: number | null; start: Date; end: Date; state: "booking" | "booked" | "removed" | "failed"; items: FlashItem[]; message: string | null }
export interface FlashStore {
  settings(): Promise<FlashSettings>
  saveSettings(settings: FlashSettings, who: string): Promise<void>
  sessions(since: Date): Promise<SavedSession[]>
  /** Noted before Shopee is asked, so a lost answer can be found. Upsert on timeslot_id. */
  noteBooking(slot: Slot): Promise<void>
  update(timeslotId: number, change: Partial<Omit<SavedSession, "timeslotId">> & { clicks?: number; reminders?: number }): Promise<void>
  runStarted(): Promise<number>
  runFinished(id: number, status: "ok" | "failed" | "off", message: string | null): Promise<void>
  failedRunsInARow(): Promise<number>
}
export function createFlashStore(service: SupabaseClient): FlashStore
```
- [ ] Step 1: tests with `fakeSupabase` from `lib/grow/test-helpers`: settings fall back to `DEFAULT_FLASH` with no row; `noteBooking` then `update` round-trips items; `failedRunsInARow` counts `failed` from the newest back, stopping at `ok`.
- [ ] Step 2–4: fail, implement, pass. Commit `feat: store for daily flash sales`.

### Task 5: The hourly run

**Files:** Create `lib/shopee/flash-sales/run.ts`, `run.test.ts`, `deps.ts`

**Interfaces — Consumes:** Tasks 2–4; `connectShopee`; `createInsightsClient(...).listModelPrices()` and `.listDiscounts(since)`; `loadOffers(service, now).models` for cost, safe prices, kits, packs, labels.
**Produces:** `export async function runFlashSales(deps: FlashDeps): Promise<{ status: "ok" | "failed" | "off"; booked: number; rebooked: number; switchedOff: number; message?: string }>` with `FlashDeps = { store: FlashStore; now: () => Date; connect: () => Promise<{ flash: FlashClient; prices: () => Promise<ModelPrice[]>; discounts: () => Promise<Discount[]> } | null>; models: () => Promise<OfferModel[]> }`, and `createFlashDeps()` in `deps.ts`.

Order inside one run (the spec's "Each hour"): settings → off: record `off`, return. Connect (null → `failed`, "Shopee is not connected right now."). Read prices, discounts, models, criteria once. List Shopee sessions from now−14 days to now+36 h. Adopt: a saved `booking` slot that Shopee lists → `booked` with its `flash_sale_id`, then read back. Book each slot from `slotsToBook` whose timeslot Shopee does not list: `noteBooking`, `create`, save id, `add`, `read`, compare (price and stock as sent and `on`, else `switchOffItems` and result `switched_off` with "Shopee saved something else."), save items. Check upcoming own sessions with `stalePrices`: starts more than 10 min away → `remove` and book again in the same run; otherwise `switchOffItems`. Running own sessions: options whose `flashPrice >= basePrice` now → `switchOffItems`. Save clicks and reminders for own sessions in the list; for own sessions that ended and have no `left` yet, `read` once and save each option's stock as `left`. Record `ok`. Any thrown error: record `failed` with `explain(error)`, return `failed`; a slot whose `create` was refused (`isRefusal`) → state `failed` with Shopee's message, run continues.

- [ ] Step 1: tests with a fake client and store:
  - books the next 36 h: 3 slots, each with 4 options at 87900/217900/217900/837900, stock 1, and notes each slot before `create`.
  - a slot Shopee already lists that the dashboard never noted is left alone (Seller Centre).
  - lost answer: `create` throws a network error after Shopee made it; next run lists it in that slot → adopted, no second `create`.
  - `add` returns a failed eye mask: that option is `refused` with the message, the others `on`.
  - read-back price 87000 instead of 87900 → that option switched off on Shopee and `switched_off`.
  - user lowered earplug to 79000: upcoming session (starts in 5 h) removed and booked again at 78900; running session gets the earplug switched off.
  - base price from the discount, not from `currentPrice` 87900 of a running session.
  - an own session that ended gets `left: 0` for the earplug whose read-back stock is 0, and is not read again next run.
  - switch off → `off`, no Shopee call.
  - `connect` null → `failed`, nothing written to Shopee.
- [ ] Step 2–4: fail, implement, pass. Commit `feat: hourly booking of shop flash sales`.

### Task 6: Route, switch and schedule

**Files:**
- Create: `app/api/shopee/flash-sales/route.ts` (POST, `x-shopee-sync-secret` like `app/api/shopee/insights/route.ts`, `maxDuration` 300), `lib/actions/flash-sales.ts`, `lib/shopee/flash-sales/switch.ts` (+ tests), `supabase/migrations/20261218000200_schedule_shopee_flash_sales.sql` (job `shopee-flash-sales`, `'40 * * * *'`, same `net.http_post` shape as `20261215000200`)
- Modify: `lib/shopee/routes.test.ts` / `public-paths.ts` / `middleware-paths.test.ts` as the insights route is registered there.

**Interfaces — Produces:** `switchFlashSales(input: { enabled: boolean; modelIds: number[] }, who: string, deps: FlashDeps): Promise<ServiceResult>`; server action `setFlashSales(input)` using `signedIn`. Turning off: save `enabled: false` first, then for own sessions upcoming → `remove`, running → `switchOff`; Shopee problems reported in the result but the switch stays off. `modelIds` must be a subset of the four Single options shown in the form.

- [ ] Step 1: tests: route 401 without the secret, 200 with it calling `runFlashSales`; `switchFlashSales` off with one upcoming and one running own session and one Seller Centre session → remove, switchOff, nothing else; an unknown model id refused.
- [ ] Step 2–4: fail, implement, pass. Commit `feat: switch and hourly route for flash sales`.

### Task 7: Grow section and offer check

**Files:**
- Create: `lib/grow/flash-sales-query.ts` (`loadFlashSales(supabase, now)` → settings, the Single options with price now and flash price, next sessions, last 14 days totals: slots, clicks, reminders, pieces sold = options with `left === 0`), `components/grow/flash-sales-section.tsx`
- Modify: `components/grow/offers-tab.tsx` (section after Bundle deals), `lib/grow/offers-query.ts` (an option whose current price equals the `flashPrice` of a running own session gets that item's `basePrice`), `lib/grow/alerts.ts` (`findFlashProblems`: options left out or refused in sessions of the next 24 h, and `failedRunsInARow() >= 3`, in the Offers section of the digest)

- [ ] Step 1: tests: `loadFlashSales` totals from fake rows; offers-query gives the earplug 88000 while its running session shows 87900; digest lists a refused eye mask once (claimed key per session and option) and three failed runs.
- [ ] Step 2–4: fail, implement, pass. Then the section: switch, four options with checkboxes, next slots with each option's state and reason, 14-day totals; an empty state "Turn it on to book every slot of the next day and a half." Commit `feat: daily flash sales in Grow`.

### Task 8: Fake Shopee, review, checks

- [ ] Add the 9 endpoints to the scratchpad stand-in (`fake-shopee.cjs`) and the tables to `server.ts`; run the route locally against it; look at the section on phone and desktop.
- [ ] Independent review of the whole branch; fix Critical/Important test-first.
- [ ] `npx vitest run`, `npx tsc --noEmit`, eslint on touched folders, `next build`. Commit. Stop for the user's yes before any migration or push.
