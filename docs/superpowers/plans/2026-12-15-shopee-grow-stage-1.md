# Shopee Grow Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a read-only Grow section to the Sheepie dashboard that shows real profit after ads, ad pace, listing health, repeat buyers and a restock forecast, with a morning digest and urgent ad alerts.

**Architecture:** Supabase pg_cron calls one new route, `POST /api/shopee/insights`, with a job name. The route reads Shopee with the stored access token (never refreshing it) and upserts into new tables. Pages and emails read only from tables, through pure calculation functions in `lib/grow/`.

**Tech Stack:** Next.js 16.0.10, React 19.2.1, Supabase (Postgres, RLS, pg_cron, pg_net), TypeScript, Tailwind 4, recharts, vitest. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-15-shopee-grow-stage-1-design.md`

## Global Constraints

- Stage 1 only reads from Shopee. No call outside the allowlist in Task 2.
- Only the existing 15-minute sync may refresh the Shopee token. Insights jobs record "skipped" when it has expired.
- Do not change order sync behaviour: `lib/shopee/sync.ts`, `store.ts`, `push.ts` and `app/api/shopee/{sync,push,token}` stay as they are.
- Never store or log buyer usernames, raw buyer IDs, review order numbers, tokens or keys.
- Dates are Jakarta dates (`YYYY-MM-DD` strings in code). Money is whole rupiah.
- Sales maths comes only from `calculateSalesOrder` in `supabase/functions/_shared/sales-metrics.ts`. Qualifying orders are `paid` and `shipped`.
- Shopee only. Pages say "Shopee only".
- All new tables: RLS on, `authenticated` may only SELECT, `service_role` writes. `shopee_order_buyers` and `grow_alerts` are service role only.
- The route must finish inside 300 seconds (`export const maxDuration = 300`); stop starting new work after 240 seconds.
- UI uses the existing components (`PageHeader`, `Stat`, `PaceBar`, `Card`, `Table`, `Badge`) and works at 375px wide.
- Baseline: 390 tests pass and 1 fails before this work (`lib/orders/duplicate-order.test.ts`, missing "Duplicate Order" text). Do not fix it here; nothing else may fail.
- Nothing in production changes until Task 12, and only after Tim says yes.

## Review Focus

1. **Shopee returns an error or an empty body halfway through a job:** earlier data stays, the part is marked failed, other parts still run. (Task 5)
2. **A product with no sales but with ad spend, or sales but no ads:** shows the real loss or 0%, never `NaN`, `Infinity` or a missing row. (Task 3)
3. **First run on 359 old reviews:** must not email old low reviews as if they were new. (Task 8)
4. **A shipment past its expected arrival date:** the forecast must not treat it as already here. (Task 10)
5. **A day with no reading (job skipped or failed):** the page says when data was last read and does not show the gap as zero. (Task 7)

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261215000100_add_shopee_insights.sql` | Tables, RLS, event seed, two functions |
| `supabase/migrations/20261215000200_schedule_shopee_insights.sql` | Cron jobs (applied last) |
| `lib/shopee/client.ts` | Modify: expose the existing internal `call` as `request` |
| `lib/shopee/insights/client.ts` | Allowlisted read-only Shopee calls, typed |
| `lib/shopee/insights/buyer-key.ts` | HMAC of the buyer ID |
| `lib/shopee/insights/store.ts` | Reads and writes for the new tables |
| `lib/shopee/insights/parts.ts` | Ads, listings, reviews, buyers, keywords: fetch and save |
| `lib/shopee/insights/run.ts` | Job runner: token check, part isolation, retries, time budget |
| `app/api/shopee/insights/route.ts` | Secret check and job dispatch |
| `lib/grow/dates.ts` | Jakarta date helpers and periods |
| `lib/grow/products.ts` | Product rows and listing-to-row rule |
| `lib/grow/profit.ts`, `events.ts`, `pace.ts`, `conversion.ts`, `keywords.ts`, `reviews.ts`, `forecast.ts` | One pure calculation each |
| `lib/grow/alerts.ts` | Pace emails and morning digest |
| `lib/grow/queries.ts` | Signed-in reads for the pages |
| `app/(dashboard)/grow/page.tsx`, `components/grow/*.tsx` | The four tabs |
| `components/restock/forecast-card.tsx` | Forecast on the Restock page |

---

### Task 1: Database tables

**Files:**
- Create: `supabase/migrations/20261215000100_add_shopee_insights.sql`
- Modify: `lib/types/database.types.ts` (append row types)
- Test: `lib/shopee/insights/migrations-contract.test.ts`, `lib/shopee/insights/insights.postgres.test.ts`

**Interfaces:**
- Produces: the tables below; `claim_grow_alert(p_key text, p_quiet_hours integer) RETURNS boolean`; `get_shopee_repeat_buyers() RETURNS jsonb`; TypeScript row types `ShopeeAdCampaignRow`, `ShopeeAdDailyRow`, `ShopeeAdShopDailyRow`, `ShopeeAdBalanceRow`, `ShopeeListingDailyRow`, `ShopeeReviewRow`, `ShopeeKeywordRow`, `GrowEventRow`, `ShopeeInsightRunRow` (column names unchanged, numbers as `number`, dates as `string`).

Columns (all Shopee IDs `BIGINT`, money `NUMERIC(14,0)`):

| Table | Columns |
|---|---|
| `shopee_ad_campaigns` | `campaign_id` PK, `item_ids BIGINT[]`, `name`, `status`, `ad_type`, `bidding_method`, `daily_budget`, `last_seen_at` |
| `shopee_ad_daily` | PK (`campaign_id`, `date`), `spend`, `impressions`, `clicks`, `direct_orders`, `direct_gmv`, `broad_orders`, `broad_gmv`, `updated_at` |
| `shopee_ad_shop_daily` | `date` PK, same metric columns, `updated_at` |
| `shopee_ad_balance` | `read_at TIMESTAMPTZ` PK, `balance`, `auto_top_up BOOLEAN` nullable |
| `shopee_listing_daily` | PK (`item_id`, `date`), `item_name`, `status`, `views`, `likes`, `sold`, `rating NUMERIC(4,2)`, `review_count` |
| `shopee_reviews` | `comment_id` PK, `item_id`, `model_id` nullable, `stars SMALLINT CHECK 1..5`, `body` nullable, `created_at` |
| `shopee_keywords` | PK (`item_id`, `keyword`, `week DATE`), `search_volume`, `suggested_bid`, `quality_score` |
| `shopee_order_buyers` | `order_id UUID` PK REFERENCES `orders(id)` ON DELETE CASCADE, `buyer_key TEXT` nullable |
| `grow_events` | `id UUID` PK, `name`, `start_date`, `end_date`, `kind CHECK IN ('double_date','payday','other')`, UNIQUE (`name`, `start_date`) |
| `grow_alerts` | `key TEXT` PK, `sent_at` |
| `shopee_insight_runs` | `id BIGINT` identity PK, `job`, `part`, `run_date`, `status CHECK IN ('running','ok','failed','skipped')`, `message`, `cursor JSONB`, `started_at`, `finished_at`; index (`part`, `run_date`, `status`) |

- [ ] **Step 1: Write the failing contract test.** For each table, assert the SQL contains `ALTER TABLE <t> ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ON <t> FROM PUBLIC, anon, authenticated`. Assert `GRANT SELECT ON <t> TO authenticated` is present for every table except `shopee_order_buyers` and `grow_alerts`, where it is absent. Assert the words `username` and `order_sn` do not appear.
- [ ] **Step 2: Run it.** `npx vitest run lib/shopee/insights/migrations-contract.test.ts`. Expected: FAIL, file not found.
- [ ] **Step 3: Write the migration.**
  - `claim_grow_alert`: single statement `INSERT ... ON CONFLICT (key) DO UPDATE SET sent_at = now() WHERE grow_alerts.sent_at < now() - make_interval(hours => p_quiet_hours) RETURNING true`; returns `false` when no row comes back. A null `p_quiet_hours` means never repeat. `SECURITY DEFINER`, `SET search_path = ''`, execute for `service_role` only.
  - `get_shopee_repeat_buyers`: `SECURITY DEFINER`, `SET search_path = ''`, execute for `authenticated`. Uses orders with `source = 'shopee_api'` and status `paid` or `shipped`, joined to non-null buyer keys, ordered by `external_created_at`. Returns `{since, buyers, repeat_buyers, orders, median_days_between, second_order: [{sku, orders}]}`. It must never return a buyer key.
  - Seed `grow_events` with `generate_series` for July 2026 to December 2027: every double date (`1.1` to `12.12`, one day) and payday (`Payday Aug 2026`, 25th to month end). Add `Ramadan 2027 (expected)`, 2027-02-08 to 2027-03-09, kind `other`.
- [ ] **Step 4: Write the Postgres test.** Same skip pattern as `lib/bio-analytics/postgres.integration.test.ts` (`TEST_DATABASE_URL`). It creates minimal `orders` and `order_line_items`, applies the migration, and asserts:

```ts
expect(await claim("a", 24)).toBe(true)
expect(await claim("a", 24)).toBe(false)
expect(await claim("a", 0)).toBe(true)
expect(await claim("b", null)).toBe(true)
expect(await claim("b", null)).toBe(false)
// buyer k1 orders on 1 and 11 Nov, k2 once, one order has a null key
expect(repeat).toMatchObject({ buyers: 2, repeat_buyers: 1, orders: 3, median_days_between: 10 })
expect(JSON.stringify(repeat)).not.toContain("k1")
expect(event12).toMatchObject({ start_date: "2026-12-12", end_date: "2026-12-12", kind: "double_date" })
expect(paydayFeb).toMatchObject({ start_date: "2027-02-25", end_date: "2027-02-28" })
```

- [ ] **Step 5: Run both** against a throwaway Docker database: `docker run --rm -d --name grow-pg -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:17`, then `TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres npx vitest run lib/shopee/insights`. Create roles `anon`, `authenticated`, `service_role` in the test setup. Expected: PASS. Stop the container afterwards.
- [ ] **Step 6: Commit** `feat(grow): add Shopee insight tables`.

---

### Task 2: Read-only Shopee client

**Files:**
- Modify: `lib/shopee/client.ts` (add `request: call` to the returned object; nothing else)
- Create: `lib/shopee/insights/client.ts`, `lib/shopee/insights/buyer-key.ts`
- Test: `lib/shopee/insights/client.test.ts`, `lib/shopee/insights/buyer-key.test.ts`

**Interfaces:**
- Consumes: `ShopeeAuth`, `ShopeeApiError`, `createShopeeClient`.
- Produces:

```ts
export const ALLOWED_PATHS: ReadonlySet<string>
export type AdMetrics = { spend: number; impressions: number; clicks: number; directOrders: number; directGmv: number; broadOrders: number; broadGmv: number }
export type AdDay = AdMetrics & { date: string }                       // YYYY-MM-DD
export type CampaignDay = AdDay & { campaignId: number }
export type Campaign = { campaignId: number; itemIds: number[]; name: string; status: string; adType: string; biddingMethod: string; dailyBudget: number }
export type Listing = { itemId: number; name: string; status: string; views: number; likes: number; sold: number; rating: number; reviewCount: number }
export type Review = { commentId: number; itemId: number; modelId: number | null; stars: number; body: string | null; createdAt: Date }
export type Keyword = { keyword: string; searchVolume: number; suggestedBid: number; qualityScore: number }
export function createInsightsClient(shopee: Pick<ReturnType<typeof createShopeeClient>, "request">, auth: ShopeeAuth): {
  getBalance(): Promise<number>
  getAutoTopUp(): Promise<boolean>
  listCampaigns(): Promise<Campaign[]>
  getShopAdDays(from: string, to: string): Promise<AdDay[]>
  getCampaignAdDays(ids: number[], from: string, to: string): Promise<CampaignDay[]>
  listListings(): Promise<Listing[]>
  getReviewPage(cursor: string): Promise<{ reviews: Review[]; nextCursor: string | null }>
  getBuyerIds(orderSns: string[]): Promise<Map<string, number>>
  getKeywords(itemId: number): Promise<Keyword[]>
}
export type InsightsClient = ReturnType<typeof createInsightsClient>
export function buyerKey(buyerUserId: number, secret: string): string   // hex HMAC-SHA256; throws if secret is shorter than 32 characters
```

Allowed paths, all `GET`, under `/api/v2/`: `ads/get_total_balance`, `ads/get_shop_toggle_info`, `ads/get_product_level_campaign_id_list`, `ads/get_product_level_campaign_setting_info`, `ads/get_all_cpc_ads_daily_performance`, `ads/get_product_campaign_daily_performance`, `ads/get_recommended_keyword_list`, `product/get_item_list`, `product/get_item_base_info`, `product/get_item_extra_info`, `product/get_comment`, `order/get_order_detail`.

Shopee facts the docs get wrong or bury (checked live on 15 December 2026):
- Ads dates are `DD-MM-YYYY`, both in requests and responses. Start and end must differ.
- `get_product_campaign_daily_performance` returns `response` as an **array** with one shop object holding `campaign_list[].metrics_list[]`; accept a bare object too. Field names: `expense`, `impression`, `clicks`, `direct_order`, `direct_gmv`, `broad_order`, `broad_gmv`.
- Limits: 100 campaign IDs, 50 item IDs (48 is not needed here), 50 order numbers, 100 reviews per page. `item_status` is a repeated parameter; send one `get_item_list` call each for `NORMAL` and `UNLIST`.
- `get_shop_toggle_info` gives `auto_top_up`; `get_total_balance` gives `total_balance`.

- [ ] **Step 1: Write the failing tests.**
  - Every client method, called with a fake `request`, only uses paths in `ALLOWED_PATHS` and method `GET`. `ALLOWED_PATHS` has exactly 12 entries, and each last segment starts with `get_`.
  - The internal guard throws `Error("Shopee endpoint not allowed: /api/v2/product/update_stock")` for a path outside the set (export it as `assertAllowed(path: string): void`).
  - `getShopAdDays("2026-11-17", "2026-12-14")` sends `start_date: "17-11-2026"`, `end_date: "14-12-2026"` and maps `date: "17-11-2026"` to `"2026-11-17"`, `expense: 350000.4` to `spend: 350000`.
  - Same start and end date throws before calling Shopee.
  - 130 campaign IDs produce two calls (100 and 30); 60 order numbers produce two calls (50 and 10).
  - A response without `response` throws `ShopeeApiError` with code `http_malformed`, not an empty list.
  - `getReviewPage` output has exactly the keys `commentId, itemId, modelId, stars, body, createdAt` when the input includes `buyer_username` and `order_sn`. Blank text becomes `null`.
  - `buyerKey(123, s)` is stable, differs from `buyerKey(124, s)`, is 64 hex characters, and throws for a 10-character secret.
- [ ] **Step 2: Run.** `npx vitest run lib/shopee/insights`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement** both files and the one-line `request` export.
- [ ] **Step 4: Run** `npx vitest run lib/shopee`. Expected: PASS, including all existing Shopee tests.
- [ ] **Step 5: Commit** `feat(grow): add read-only Shopee insights client`.

---

### Task 3: Dates, product rows and profit

**Files:**
- Create: `lib/grow/dates.ts`, `lib/grow/products.ts`, `lib/grow/profit.ts`
- Test: one `.test.ts` beside each

**Interfaces:**
- Produces:

```ts
// dates.ts
export type Period = { key: "7d" | "28d" | "month" | "last_month"; start: string; end: string; label: string }
export function jakartaDate(now: Date): string
export function jakartaHour(now: Date): number
export function addDays(date: string, days: number): string
export function daysInclusive(start: string, end: string): number
export function resolvePeriod(key: string | undefined, today: string): Period   // unknown key -> 28d
// products.ts
export type ProductRowKey = "cervi" | "cervi_case" | "lumi" | "calmi" | "kits" | "other"
export const PRODUCT_ROWS: { key: ProductRowKey; label: string; skus: string[] }[]
export function rowForSku(sku: string, bundleSkus: ReadonlySet<string>): ProductRowKey
export function rowForListing(skus: string[], bundleSkus: ReadonlySet<string>): ProductRowKey | null
// profit.ts
export type ProfitOrder = { channelFees: number | null; externalStatus: string | null; source: string; lines: { sku: string; quantity: number; packSize: string | null; sellingPrice: number; unitCost: number | null }[] }
export type ProfitRow = { key: ProductRowKey | "unassigned"; label: string; units: number; sales: number; fees: number; cost: number; ads: number; profit: number; adShare: number | null; costComplete: boolean }
export type ProfitReport = { rows: ProfitRow[]; total: ProfitRow; estimate: boolean; adsMissingDays: number }
export function buildProfit(input: { orders: ProfitOrder[]; bundleSkus: ReadonlySet<string>; listingRow: ReadonlyMap<number, ProductRowKey | null>; campaignItems: ReadonlyMap<number, number[]>; campaignDays: { campaignId: number; spend: number }[]; shopAdTotal: number; shopAdDayCount: number; periodDays: number }): ProfitReport
```

Rules: periods end yesterday, except `month` on the 1st, which is that single day. `rowForListing` drops bundle SKUs first: one main row left returns it; only bundles returns `kits`; two or more main rows, or no SKUs, returns `null`. Campaign spend goes to its listing's row; `null`, unknown or multi-row campaigns go to `unassigned`. `unassigned` also absorbs `shopAdTotal` minus the campaign sum, so total ads equal Shopee's shop total. Show the `unassigned` row only when its ads are not 0. `adShare` is ads ÷ sales, `null` when sales are 0. `estimate` is true when any `shopee_api` order is not `COMPLETED`. `adsMissingDays` = `periodDays − shopAdDayCount`. Keep rows with sales or ads; drop rows with neither.

- [ ] **Step 1: Write the failing tests.** The fixed example from the spec (one order per product, quantity 1, `unitCost` = cost):

```ts
const sales = [
  ["Cervi-001", 32_622_000, 7_146_372, 10_051_080],
  ["Lumi-001", 24_864_530, 5_816_029, 7_358_176],
  ["Calmi-002", 10_199_939, 2_383_204, 1_277_200],
  ["DeepSleep-Kit", 4_940_800, 1_096_283, 1_337_721],
]
// campaigns: 459689924 -> 55952823103 4_864_281; 461300372 -> 40426532493 2_662_111;
//            471459253 -> 25697801158 896_980;   480925183 -> 25697801158 1_638_330
expect(row("cervi").profit).toBe(12_889_238)
expect(row("lumi").profit).toBe(6_826_044)
expect(row("calmi").profit).toBe(3_877_424)
expect(row("kits")).toMatchObject({ ads: 0, adShare: 0, profit: 2_506_796 })
expect(report.total).toMatchObject({ sales: 72_627_269, ads: 10_061_702, profit: 26_099_502 })
expect(rowForListing(["DeepSleep-Kit", "Lumi-001", "Lumi-002"], bundles)).toBe("lumi")
expect(rowForListing(["DeepSleep-Kit"], bundles)).toBe("kits")
expect(rowForListing(["Lumi-001", "Cervi-001"], bundles)).toBeNull()
```

  Also: ads with no sales gives a negative profit and `adShare: null`; sales with no ads gives `adShare: 0`; `shopAdTotal` 1,000 above the campaign sum gives an `unassigned` row of 1,000; no orders and no ads gives an empty list and zero totals with no `NaN`; a pack of 3 counts 3 units; `jakartaDate(new Date("2026-12-14T17:30:00Z"))` is `"2026-12-15"`; `resolvePeriod("28d", "2026-12-15")` is 2026-11-17 to 2026-12-14; `last_month` from `2027-01-05` is 2026-12-01 to 2026-12-31.
- [ ] **Step 2: Run** `npx vitest run lib/grow`. Expected: FAIL.
- [ ] **Step 3: Implement.** `buildProfit` calls `calculateSalesOrder` per order with line keys equal to the line index, then sums lines by `rowForSku`. Round only the final figures.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): calculate profit after ads per product`.

---

### Task 4: Pace, conversion, keywords, reviews and events

**Files:**
- Create: `lib/grow/pace.ts`, `conversion.ts`, `keywords.ts`, `reviews.ts`, `events.ts`
- Test: one `.test.ts` beside each

**Interfaces:**
- Consumes: `addDays`, `daysInclusive`.
- Produces:

```ts
// pace.ts
export function balanceRunway(balance: number, lastSevenDays: number[]): { averagePerDay: number; daysLeft: number | null }
export function balanceIsLow(daysLeft: number | null): boolean                      // daysLeft < 5
export function budgetUsedEarly(c: { status: string; dailyBudget: number; spendToday: number }, hour: number): boolean
// conversion.ts
export type ConversionCheck = { recent: number | null; before: number | null; recentClicks: number; dropped: boolean }
export function checkAdConversion(days: { date: string; clicks: number; directOrders: number }[], lastDay: string): ConversionCheck
export function viewConversion(views: number, orders: number, readings: number): { status: "collecting"; readings: number } | { status: "ready"; rate: number | null }
// keywords.ts
export function keywordInTitle(keyword: string, title: string): boolean
export function compareKeywords(current: Keyword[], previous: Keyword[] | null): (Keyword & { isNew: boolean; change: number | null })[]
// reviews.ts
export type ReviewTopic = "comfort" | "size" | "delivery" | "material" | "noise" | "smell"
export const TOPIC_WORDS: Record<ReviewTopic, string[]>
export function reviewTopics(body: string | null): ReviewTopic[]
// events.ts
export type GrowEvent = { name: string; start: string; end: string; kind: "double_date" | "payday" | "other" }
export type DayTotals = { date: string; sales: number; orders: number; ads: number; profit: number }
export type Recap = { event: GrowEvent; inProgress: boolean; actual: Omit<DayTotals, "date">; normal: Omit<DayTotals, "date"> | null; baselineDays: number }
export function buildRecap(event: GrowEvent, events: GrowEvent[], days: ReadonlyMap<string, DayTotals>, today: string): Recap | null
```

Rules: `budgetUsedEarly` needs status `ongoing`, budget above 0, spend at least 95% of budget, hour below 18. `checkAdConversion` compares the 7 days ending `lastDay` with the 28 days before them; dropped when recent is at most 70% of before and recent clicks are at least 100. `viewConversion` is ready at 30 readings. `compareKeywords` sorts by volume descending; `change` is set only when it is 25% or more either way; `previous === null` marks nothing as new. `buildRecap`: baseline is the average of the 28 most recent days before the event that have data and are not inside any `double_date` or `payday` event, times the number of event days counted; `null` normal when fewer than 14 such days exist; today and future days are not counted; an event that has not started returns `null`. `other` events do not exclude baseline days.

`TOPIC_WORDS` (lower case, matched on word starts; `pas` only as a whole word, so "pasti" does not match): comfort `nyaman, empuk, lembut, enak, sakit, pegal`; size `ukuran, kecil, besar, kebesaran, kekecilan, longgar, sempit, pas`; delivery `kirim, pengiriman, sampai, cepat, lama, packing, kemasan`; material `bahan, katun, kain, jahitan, kualitas`; noise `suara, bising, berisik, kedap, hening`; smell `bau, aroma, wangi`.

- [ ] **Step 1: Write the failing tests.**

```ts
expect(balanceRunway(6_213_348, Array(7).fill(370_000)).daysLeft).toBeCloseTo(16.8, 1)
expect(balanceRunway(1_000_000, Array(7).fill(0)).daysLeft).toBeNull()
expect(balanceIsLow(4.9)).toBe(true); expect(balanceIsLow(5)).toBe(false); expect(balanceIsLow(null)).toBe(false)
expect(budgetUsedEarly({ status: "ongoing", dailyBudget: 150_000, spendToday: 142_500 }, 17)).toBe(true)
expect(budgetUsedEarly({ status: "ongoing", dailyBudget: 150_000, spendToday: 150_000 }, 18)).toBe(false)
expect(budgetUsedEarly({ status: "ongoing", dailyBudget: 0, spendToday: 90_000 }, 9)).toBe(false)
expect(budgetUsedEarly({ status: "paused", dailyBudget: 150_000, spendToday: 150_000 }, 9)).toBe(false)
expect(keywordInTitle("penutup mata tidur", "Sheepie LumiCloud Eye Mask | Penutup Mata Tidur Premium")).toBe(true)
expect(keywordInTitle("mata", "Matahari")).toBe(false)
expect(reviewTopics("Bahannya lembut, pengiriman cepat")).toEqual(["comfort", "delivery", "material"])
expect(reviewTopics(null)).toEqual([])
```

  Conversion: 28 days of 50 clicks and 2 orders, then 7 days of 20 clicks and 0 or 1 orders totalling 3 → before 4%, recent 3/140, dropped true; the same with 90 recent clicks → dropped false; zero earlier clicks → `before: null`, dropped false. Recap: flat 8 orders a day before 12.12 and 29 on the day gives actual 29, normal 8; a payday inside the window is skipped and an older day is used instead; a 6-day payday multiplies normal by 6; an event starting tomorrow gives `null`; only 10 earlier days gives `normal: null`.
- [ ] **Step 2: Run** `npx vitest run lib/grow`. Expected: the new files FAIL.
- [ ] **Step 3: Implement** the five files.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): add pace, conversion, keyword, review and event rules`.

---

### Task 5: Jobs and store

**Files:**
- Create: `lib/shopee/insights/store.ts`, `lib/shopee/insights/parts.ts`, `lib/shopee/insights/run.ts`
- Test: `lib/shopee/insights/parts.test.ts`, `lib/shopee/insights/run.test.ts`

**Interfaces:**
- Consumes: Task 2 client and types; `ShopeeStore.getConnection`.
- Produces:

```ts
// store.ts
export function createInsightsStore(supabase: SupabaseClient): InsightsStore
export interface InsightsStore {
  saveCampaigns(rows: Campaign[], seenAt: Date): Promise<void>
  saveCampaignDays(rows: CampaignDay[]): Promise<void>
  saveShopAdDays(rows: AdDay[]): Promise<void>
  saveBalance(readAt: Date, balance: number, autoTopUp: boolean | null): Promise<void>
  saveListings(date: string, rows: Listing[]): Promise<void>
  saveReviews(rows: Review[]): Promise<{ added: number }>
  saveKeywords(week: string, itemId: number, rows: Keyword[]): Promise<void>
  ordersWithoutBuyer(limit: number): Promise<{ id: string; orderSn: string }[]>   // shopee_api orders, oldest first
  saveBuyers(rows: { orderId: string; buyerKey: string | null }[]): Promise<void>
  liveListingIds(): Promise<number[]>                                             // latest reading, status NORMAL
  startRun(job: string, part: string, runDate: string): Promise<number>
  finishRun(id: number, result: { status: "ok" | "failed" | "skipped"; message?: string; cursor?: unknown }): Promise<void>
  partIsDone(part: string, runDate: string): Promise<boolean>
  lastCursor(part: string): Promise<unknown>
}
// parts.ts
export type PartDeps = { client: InsightsClient; store: InsightsStore; now: () => Date; timeLeft: () => boolean; buyerSecret: string | undefined }
export type Part = (deps: PartDeps) => Promise<{ cursor?: unknown } | void>
export const dailyParts: { name: "ads" | "listings" | "reviews" | "buyers"; run: Part }[]
export const hourlyAds: Part
export const weeklyKeywords: Part
// run.ts
export type InsightJob = "ads_hourly" | "daily" | "weekly"
export type JobResult = { job: InsightJob; parts: { part: string; status: "ok" | "failed" | "skipped" | "already_done"; message?: string }[] }
export function runInsightJob(job: InsightJob, deps: { connection: () => Promise<ShopeeConnection | null>; makeClient: (auth: ShopeeAuth) => InsightsClient; store: InsightsStore; now: () => Date; buyerSecret: string | undefined }): Promise<JobResult>
```

Behaviour:
- **ads:** save campaigns and settings, the auto top-up flag with a balance reading, then the last 7 complete days for shop and campaigns. Then backfill backwards in 28-day windows while `timeLeft()`. Cursor: `{ nextEnd: "YYYY-MM-DD" }` or `{ done: true }`. Earliest date is six calendar months before today plus one day; the `ads.performance.error_date_too_old` error also ends the backfill as done. Later runs skip a finished backfill.
- **listings:** one row per listing for today's Jakarta date.
- **reviews:** page until a page adds 0 new reviews or there are no more.
- **buyers:** up to 500 orders per run. A missing ID saves a `null` key, so it is not asked again. With no secret, fail with "SHOPEE_BUYER_HASH_SECRET is not set".
- **hourlyAds:** balance, then yesterday-to-today campaign days for `ongoing` campaigns.
- **weeklyKeywords:** every live listing; `week` is that week's Monday. One listing failing is reported but does not stop the others.
- **runInsightJob:** no connection, or a token expiring within 60 seconds, records every part as `skipped` and makes no Shopee call. `daily` parts already `ok` for that date return `already_done`. Each part has its own try/catch. Messages are cut to 300 characters and never include a URL query.

- [ ] **Step 1: Write the failing tests** with an in-memory store and a fake client:
  - `daily runs every part and records ok`
  - `one failing part does not stop the others` (reviews throws; ads, listings and buyers are `ok`, reviews is `failed` with its message)
  - `a retry only runs unfinished parts`
  - `an expired token skips everything without calling Shopee` (assert zero client calls and no refresh call)
  - `running ads twice gives the same rows`
  - `backfill continues from the saved cursor when time runs out`
  - `backfill stops at the too-old error and marks done`
  - `an error halfway through backfill keeps the windows already saved` (Review Focus 1)
  - `buyers stores only a key` (the saved value is not the raw ID and matches `buyerKey`)
  - `an access token in an error message is not stored`
- [ ] **Step 2: Run** `npx vitest run lib/shopee/insights`. Expected: FAIL.
- [ ] **Step 3: Implement** the three files. Upsert in chunks of 500. Wait 200 ms between Shopee calls.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): collect Shopee ads, listings, reviews and buyers`.

---

### Task 6: The route

**Files:**
- Create: `app/api/shopee/insights/route.ts`, `lib/shopee/insights/deps.ts`
- Modify: `lib/shopee/public-paths.ts` (add `/api/shopee/insights`), `lib/shopee/middleware-paths.test.ts`
- Test: `lib/shopee/insights/route.test.ts`

**Interfaces:**
- Consumes: `runInsightJob`, `secretsMatch`, `createShopeeClientFromEnv`, `createServiceClient`, and from Task 8 `sendPaceAlerts(deps)` and `sendMorningDigest(deps)`. Until Task 8, leave `digest` returning 400 and send no emails.
- Produces: `POST /api/shopee/insights` with body `{ "job": "ads_hourly" | "daily" | "weekly" | "digest" }`, header `x-shopee-sync-secret`.

- [ ] **Step 1: Write the failing tests:** wrong or missing secret gives 401 and runs nothing; missing env secret gives 500; unknown job or invalid JSON gives 400; `daily` runs the job and returns its result with `cache-control: no-store`; a thrown error gives 500 without the secret in the body; the path is public in the middleware and `/api/shopee/insights/x` is not.
- [ ] **Step 2: Run** `npx vitest run lib/shopee`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, following `app/api/shopee/sync/route.ts`, with `maxDuration = 300`.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Check against real Shopee without production writes.** Write `lib/shopee/insights/live.test.ts`, skipped unless `LIVE_SHOPEE_ENV_FILE` points to the main checkout's `.env.shopee.local`. Read only `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY` and `SHOPEE_SYNC_SECRET` from it. It runs the `ads` and `listings` parts with the real client and an in-memory store, taking the token from the dashboard's `/api/shopee/token`. Print totals only. Expected: each day's campaign sum is within Rp1,000 of the shop total; November 2026 spend is Rp10,158,208. If a campaign Shopee no longer lists makes a day differ, confirm the difference lands in `unassigned`.
- [ ] **Step 6: Commit** `feat(grow): add the insights job route`.

---

### Task 7: Grow page with Profit and Ads tabs

**Files:**
- Create: `lib/grow/queries.ts`, `app/(dashboard)/grow/page.tsx`, `components/grow/grow-tabs.tsx`, `components/grow/data-note.tsx`, `components/grow/profit-tab.tsx`, `components/grow/recap-card.tsx`, `components/grow/ads-tab.tsx`
- Modify: `components/shell/nav-items.ts` (Growth group, first item: `/grow`, label "Grow", icon `TrendingUp`; add to `MORE_HREFS`), `app/(dashboard)/more/page.tsx` (detail: "Shopee profit, ads, listings and buyers")
- Test: `lib/grow/queries.test.ts`, `lib/grow/page-contract.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:

```ts
export type Freshness = { lastOk: string | null; lastFailed: { at: string; message: string } | null }
export async function getFreshness(parts: string[]): Promise<Record<string, Freshness>>
export async function getProfitTab(period: Period, today: string): Promise<{ report: ProfitReport; recaps: Recap[]; autoTopUp: boolean | null; freshness: Freshness }>
export async function getAdsTab(now: Date): Promise<{ balance: number | null; daysLeft: number | null; averagePerDay: number; campaigns: { id: number; name: string; rowLabel: string; status: string; budget: number; spendToday: number; spend28: number; sales28: number }[]; trend: AdDay[]; freshness: Freshness }>
```

Use `fetchAllRows` for orders and daily rows (Supabase cuts results at 1,000). Filter orders by `channel = 'shopee'` and `order_date` between the period dates. The URL holds the state: `/grow?tab=profit&period=28d`.

On screen: header "Grow", description "Shopee only". Profit tab: total stats, then the product table (cards at phone width), the note "Kits are sold inside the eye mask and earplug listings, which carry their ads", an "Estimate" badge when `estimate`, "Ad data is missing for N days" when `adsMissingDays > 0`, and a warning when `autoTopUp` is true: "Automatic ad top-up is on. Ads may be counted twice; check the fees." Recap card: the last 6 events. Ads tab: balance and days left, budget against spend today per ongoing campaign, 28-day trend. `DataNote` shows "Updated 15 Dec, 05:31", "Not read yet", or "Last read failed on …: …".

- [ ] **Step 1: Write the failing tests** with a fake Supabase client: 1,500 orders across two pages are all counted; `getProfitTab` gives `adsMissingDays: 3` when 25 of 28 days exist (Review Focus 5); no readings gives `balance: null` and `daysLeft: null`; a failed run after an OK run returns both. Contract test: `/grow` is in `NAV_GROUPS` and `MORE_HREFS`.
- [ ] **Step 2: Run** `npx vitest run lib/grow`. Expected: FAIL.
- [ ] **Step 3: Implement** queries, then the page and components. Load the `dataviz` skill before writing the trend chart, and the `frontend-design` skill before the layout.
- [ ] **Step 4: Run** `npx vitest run lib/grow && npx tsc --noEmit && npx eslint app/\(dashboard\)/grow components/grow lib/grow`. Expected: PASS with no errors.
- [ ] **Step 5: Look at it** at desktop and 375px, in three states: full data, no data yet, last read failed. Use a local Supabase (`supabase start`) with the migrations and made-up seed data, never production writes. If the old migrations do not replay on an empty database, render the page components with fixture props instead and say so. Expected: no console errors and no sideways page scroll.
- [ ] **Step 6: Commit** `feat(grow): add the Grow page with profit and ads`.

---

### Task 8: Emails

**Files:**
- Create: `lib/grow/alerts.ts`
- Modify: `lib/shopee/alerts.ts` (export the existing `sendEmail` as `sendDashboardEmail` and `escapeHtml`; no other change), `app/api/shopee/insights/route.ts` (call them)
- Test: `lib/grow/alerts.test.ts`

**Interfaces:**
- Consumes: `claim_grow_alert`, Task 4 rules.
- Produces:

```ts
export type AlertDeps = { supabase: SupabaseClient; now: () => Date; fetchImpl?: typeof fetch }
export async function sendPaceAlerts(deps: AlertDeps): Promise<{ sent: string[] }>
export async function sendMorningDigest(deps: AlertDeps): Promise<{ sent: boolean; items: number }>
```

| Alert | Key | Quiet hours |
|---|---|---|
| Ad balance low | `ad_balance` | 24 |
| Budget used early | `budget:<campaignId>:<date>` | never again |
| Low review | `review:<commentId>` | never again |
| Conversion drop | `conversion:<itemId>` | 336 (14 days) |
| Failed read | `failed:<part>:<date>` | never again |

Claim before sending. If the send fails, delete the claimed keys and throw. Low reviews count only when created in the last 3 days. The digest has one email with sections, and sends nothing when there are no items. Subjects: "Sheepie: Shopee ad balance lasts about N days", "Sheepie: <campaign> used its budget by HH:00", "Sheepie this morning: N things to check". Bodies link to the matching Grow tab. Escape all text from Shopee.

The route sends pace alerts after `ads_hourly` only when its part is `ok`. An email failure is logged and never fails the job.

- [ ] **Step 1: Write the failing tests:** a low balance sends once, and a second call within 24 hours sends nothing; a 2-star review from 60 days ago is not sent and one from yesterday is (Review Focus 3); an empty digest sends nothing; a failed send releases its keys so the next run tries again; `<script>` in a review is escaped; a review email never includes a username or order number.
- [ ] **Step 2: Run** `npx vitest run lib/grow/alerts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then connect `digest` and the pace alerts in the route and extend its tests.
- [ ] **Step 4: Run** `npx vitest run lib/grow lib/shopee`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): add ad alerts and the morning digest`.

---

### Task 9: Listings tab

**Files:**
- Create: `components/grow/listings-tab.tsx`, `components/grow/keyword-table.tsx`, `components/grow/review-list.tsx`
- Modify: `lib/grow/queries.ts`, `app/(dashboard)/grow/page.tsx`
- Test: `lib/grow/queries.test.ts`

**Interfaces:**
- Produces: `getListingsTab(today: string): Promise<{ listings: { itemId: number; name: string; rowLabel: string; rating: number; reviewCount: number; ad: ConversionCheck; view: ReturnType<typeof viewConversion>; keywords: (Keyword & { isNew: boolean; change: number | null; inTitle: boolean })[] }[]; lowReviews: ReviewView[]; textReviews: ReviewView[]; reviewsPerWeek: { week: string; count: number }[]; freshness: Record<"listings" | "reviews" | "keywords", Freshness> }>` with `ReviewView = { id: number; product: string; stars: number; body: string | null; topics: ReviewTopic[]; createdAt: string }`.

Order lines do not record the listing. View conversion therefore counts orders of the listing's product row and is shown only when exactly one live listing maps to that row; otherwise the tab shows ad conversion alone. Live listings only, most views first. Keywords: top 10 with "Show all". Low reviews first, then all reviews with text, filtered by product and topic.

- [ ] **Step 1: Write the failing tests:** 12 readings gives `collecting` with 12; two live listings for one row gives no view rate; only `NORMAL` listings appear; keywords from the latest week are compared with the week before; a 3-star review is in `lowReviews` and a 4-star is not.
- [ ] **Step 2: Run** `npx vitest run lib/grow`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests, types and lint as in Task 7, and look at it at desktop and 375px. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): add listing conversion, keywords and reviews`.

---

### Task 10: Restock forecast

**Files:**
- Create: `lib/grow/forecast.ts`, `lib/grow/forecast-query.ts`, `components/restock/forecast-card.tsx`
- Modify: `lib/restock/guidance.ts` (add `slowestLatestLeadTime(input: AverageLatestLeadTimesInput): number | null`, same samples as `averageLatestLeadTimes`, maximum instead of average), `lib/actions/orders.ts` (`getReorderRecommendations` also returns `slowestLeadDays` per route), `app/(dashboard)/restock/page.tsx`, `components/restock/restock-client.tsx` (render the card under the header)
- Test: `lib/grow/forecast.test.ts`, `lib/restock/guidance.test.ts`

**Interfaces:**
- Produces:

```ts
export type Incoming = { quantity: number; expected: string; late: boolean }
export type ForecastInput = { today: string; stock: number; avgDaily: number; incoming: Incoming[]; leadDays: number; slowestLeadDays: number; bufferDays: number; events: GrowEvent[]; upliftPercent: number }
export type Forecast = { firstRunOut: string | null; gapDays: number; finalRunOut: string | null; orderBy: string | null; worstOrderBy: string | null; overdue: boolean }
export function forecastStock(input: ForecastInput): Forecast
export function expectedArrival(orderDate: string, leadDays: number, today: string): { expected: string; late: boolean }
export async function getRestockForecast(now: Date): Promise<ForecastItem[]>
export type ForecastItem = { sku: string; name: string; stock: number; avgDaily: number; recentDaily: number; routes: (Omit<ForecastInput, "today" | "stock" | "avgDaily" | "upliftPercent"> & { mode: "Air" | "Sea"; isFallback: boolean })[] }
```

Algorithm: simulate from tomorrow, up to 365 days. Incoming stock lands at the start of its day; then subtract `avgDaily × (1 + uplift)` on event days, `avgDaily` otherwise; stock never goes below 0. `firstRunOut` is the first day stock reaches 0. `gapDays` is the days from then to the next arrival. `finalRunOut` is the first day stock is 0 with nothing more on the way. `orderBy` = `finalRunOut − leadDays − bufferDays`; `worstOrderBy` uses `slowestLeadDays`. `overdue` when `orderBy <= today`. With `avgDaily` 0, everything is `null`. `leadDays` is the learned average, else `fallbackLeadMax`. A shipment whose expected date has passed is moved to 7 days from today and marked `late`.

`avgDaily` is the dashboard's existing speed (since 1 June 2026), so Today, Products and Restock agree. `recentDaily` is the last 28 days, by the same ledger rule; the card shows the run-out date for both, because recent sales are faster. The uplift field is local state on the card: not saved, not in emails.

- [ ] **Step 1: Write the failing tests:**

```ts
const base = { today: "2026-12-15", stock: 10, avgDaily: 1, incoming: [], leadDays: 41, slowestLeadDays: 78, bufferDays: 14, events: [], upliftPercent: 0 }
expect(forecastStock(base)).toEqual({ firstRunOut: "2026-12-25", gapDays: 0, finalRunOut: "2026-12-25", orderBy: "2026-10-31", worstOrderBy: "2026-09-24", overdue: true })
expect(forecastStock({ ...base, incoming: [{ quantity: 20, expected: "2026-12-30", late: false }] })).toMatchObject({ firstRunOut: "2026-12-25", gapDays: 5, finalRunOut: "2027-01-18" })
expect(forecastStock({ ...base, incoming: [{ quantity: 20, expected: "2026-12-20", late: false }] })).toMatchObject({ firstRunOut: "2027-01-14", gapDays: 0, finalRunOut: "2027-01-14" })
expect(forecastStock({ ...base, upliftPercent: 100, events: [{ name: "x", start: "2026-12-16", end: "2026-12-16", kind: "other" }] }).firstRunOut).toBe("2026-12-24")
expect(forecastStock({ ...base, avgDaily: 0 }).firstRunOut).toBeNull()
expect(expectedArrival("2026-10-01", 41, "2026-12-15")).toEqual({ expected: "2026-12-22", late: true })
```

  Also: stock 0 today gives `firstRunOut` of today; `slowestLatestLeadTime` returns 82 for samples of 82, 78 and 41 days, and looks only at the same SKU and mode.
- [ ] **Step 2: Run** `npx vitest run lib/grow/forecast.test.ts lib/restock`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** again, then the whole suite. Expected: PASS except the one baseline failure.
- [ ] **Step 5: Look at it** at desktop and 375px with a product that is overdue, one with a gap and one that is fine. Commit `feat(restock): forecast run-out and order-by dates`.

---

### Task 11: Customers tab

**Files:**
- Create: `components/grow/customers-tab.tsx`
- Modify: `lib/grow/queries.ts`, `app/(dashboard)/grow/page.tsx`
- Test: `lib/grow/queries.test.ts`

**Interfaces:**
- Consumes: `get_shopee_repeat_buyers()`.
- Produces: `getCustomersTab(): Promise<{ since: string | null; buyers: number; repeatBuyers: number; repeatRate: number | null; medianDays: number | null; secondOrder: { label: string; orders: number }[]; freshness: Freshness }>`.

On screen: repeat rate, buyers, typical days between orders, what the second order contained (by product row), and the line "Counts Shopee orders since <date>. Buyers are stored as a scrambled code, with no names or addresses."

- [ ] **Step 1: Write the failing tests:** 0 buyers gives `repeatRate: null`; 1 of 4 gives 0.25; Lumi-001 and Lumi-002 second orders combine into one LumiCloud line.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests, types and lint, and look at it at both widths. Expected: PASS.
- [ ] **Step 5: Commit** `feat(grow): add the repeat buyer report`.

---

### Task 12: Schedule and release

**Files:**
- Create: `supabase/migrations/20261215000200_schedule_shopee_insights.sql`
- Modify: `lib/shopee/insights/migrations-contract.test.ts`, `.env.example` (names only: `SHOPEE_BUYER_HASH_SECRET`)

Cron times in UTC, same pattern as `20261105000200_schedule_shopee_sync.sql`, `timeout_milliseconds := 290000`:

| Job name | Schedule (UTC) | Body |
|---|---|---|
| `shopee-insights-ads-hourly` | `20 * * * *` | `{"job":"ads_hourly"}` |
| `shopee-insights-daily` | `30 22,23 * * *` and `30 0 * * *` (as `-retry`) | `{"job":"daily"}` |
| `shopee-insights-weekly` | `0 23 * * 0` | `{"job":"weekly"}` |
| `shopee-insights-digest` | `0 1 * * *` | `{"job":"digest"}` |

- [ ] **Step 1: Write the failing contract test:** all five job names, schedules, the route URL and the secret header are present, and each job is unscheduled first if it exists. Then write the migration and run it. Expected: PASS.
- [ ] **Step 2: Full check.** `npx vitest run && npx tsc --noEmit && npm run lint && npm run build`. Expected: only the baseline failure.
- [ ] **Step 3: Commit** `feat(grow): schedule the insights jobs`. Run a whole-branch review and fix what it finds.
- [ ] **Step 4: STOP. Ask Tim** for a yes on each: push the branch and open a pull request; apply the table migration to production; add `SHOPEE_BUYER_HASH_SECRET` (Tim generates and enters it in Vercel); merge and deploy; turn on the schedule.
- [ ] **Step 5: Release in this order:** table migration, secret, deploy, then run `daily` once and compare with Shopee (November 2026 ads Rp10,158,208; daily campaign sums within Rp1,000). Only then apply the schedule migration.
- [ ] **Step 6: Check the next morning:** every part `ok` in `shopee_insight_runs`, order sync still succeeding every 15 minutes, and no unexpected emails.

**To undo:** unschedule the five jobs. Order sync is not affected.
