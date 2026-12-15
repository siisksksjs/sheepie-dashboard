# Shopee Grow, stage 1: see clearly

Date: 15 December 2026. Status: approved by Tim on 15 December 2026.

## Why

Tim wants to grow Sheepie's Shopee sales with automation. Stages 2 to 5 will change prices, promotions, ads and listings. Before that, the dashboard must show what makes money. Today it cannot: Shopee ads spent Rp10.16M in November 2026, and the dashboard has recorded no ad spend after May.

What the first real numbers look like (Shopee, 17 Nov to 14 Dec 2026, tested against live data):

| Product | Sales | Profit before ads | Ads | Profit after ads | Ads as % of sales |
|---|---|---|---|---|---|
| CerviCloud pillow (incl. pillow case) | 32.62M | 15.42M | 2.54M | 12.89M | 8% |
| LumiCloud eye mask | 24.86M | 11.69M | 4.86M | 6.83M | 20% |
| CalmiCloud earplug | 10.20M | 6.54M | 2.66M | 3.88M | 26% |
| Kits | 4.94M | 2.51M | 0 | 2.51M | 0% |
| Total | 72.63M | 36.16M | 10.06M | 26.10M | 14% |

Profit is after Shopee fees and product cost, before packaging, salaries and rent. Kits show no ads because their sales happen inside the eye mask and earplug listings, which carry the ad spend.

## What Tim decided

- The eight reports below (ticked on the Shopee API map page).
- Build inside the existing dashboard, in a new section called **Grow**.
- Hosting stays on Vercel and Supabase. The G10 is a helper, not the host.
- Stage 1 only reads from Shopee.
- The repeat buyer report stores a scrambled buyer ID, never names or addresses.

Everything else here is Claude's proposal. A fresh reviewer checked this design; the calls made from that review are the ad rule for kits, reusing the current lead-time rule, leaving restock emails alone, keeping the uplift unsaved, and not changing the order sync.

## Goals

1. Every morning, yesterday's sales, fees, product cost and ads are in one place, per product.
2. Tim hears about a problem (ads about to stop, stock running out, a bad review) without opening the dashboard.
3. History starts building now. Shopee serves only about 6 months of ad history, and it keeps no history of listing views.

## Not in stage 1

- Any change to Shopee: prices, vouchers, ads, stock, listings, review replies.
- Tokopedia or TikTok ads. Those rows stay out, and the page says "Shopee only".
- Writing ad spend into the finance ledger.
- AI summaries. There are 359 reviews and only 62 contain text, so they can simply be read.
- Anything running on the G10. The nightly backup is a separate job.

## What would make this a failure

- Numbers that look exact but are not. Estimates and missing data must be labelled.
- A new job that breaks order sync or disconnects the shop.
- So many emails that Tim ignores them.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. New section in the dashboard (Tim's pick)** | Reuses login, orders, costs, stock, emails and the one safe Shopee token. Adds code to an app already in use. |
| B. A separate app | Clean start, but copies all of that data, and two apps renewing one token can disconnect the shop. |
| C. Collect data on the G10 | No hosting limits, but reports stop when the power or internet does. |

## How it works

1. Supabase's scheduler calls a new route, `POST /api/shopee/insights`, with a `job` name. It uses the same secret header as the order sync.
2. The route takes the stored access token and calls Shopee's read-only endpoints.
3. Results go into new tables. Pages read only those tables and existing ones, never Shopee directly.

**Token rule.** Only the existing 15-minute sync may refresh the token. If the token has expired, the job records "skipped" and its next run catches up. It never refreshes.

**Read-only rule.** The insights client holds a fixed list of allowed endpoints, and a test fails if one outside the list is called.

| Job | When (WIB) | Shopee endpoints |
|---|---|---|
| `ads_hourly` | every hour at :20 | `ads.get_total_balance`, `ads.get_product_campaign_daily_performance` (yesterday to today; Shopee rejects equal start and end dates) |
| `daily` | 05:30, retried 06:30 and 07:30 if unfinished | `ads.get_shop_toggle_info`, `ads.get_product_level_campaign_id_list`, `ads.get_product_level_campaign_setting_info`, `ads.get_all_cpc_ads_daily_performance`, `ads.get_product_campaign_daily_performance`, `product.get_item_list`, `product.get_item_base_info`, `product.get_item_extra_info`, `product.get_comment`, `order.get_order_detail` (buyer ID only) |
| `weekly` | Monday 06:00 | `ads.get_recommended_keyword_list` per live listing |
| `digest` | 08:00 | none; reads tables and sends the email |

Rules for every job:

- Safe to run twice: rows are upserted on their natural key.
- `daily` re-reads the last 7 days of ads, because Shopee updates recent figures.
- Each part of `daily` succeeds or fails alone. A failed review read must not lose the ads read.
- First run: fill ads back as far as Shopee allows (about 6 months) in windows of at most 28 days, all reviews, and buyer IDs for synced orders.
- The route finishes within Vercel Hobby's 300-second limit. Longer backfills continue on the next run from a saved position.

## New tables

All have row-level security: signed-in users read, only the service role writes. Dates are Jakarta dates. Money is whole rupiah.

| Table | Key | Holds |
|---|---|---|
| `shopee_ad_campaigns` | campaign_id | listing, status, daily budget, type, last seen |
| `shopee_ad_daily` | campaign_id, date | spend, views, clicks, orders and sales (both direct and broad) |
| `shopee_ad_shop_daily` | date | shop totals, used to check the campaign sum |
| `shopee_ad_balance` | read_at | balance |
| `shopee_listing_daily` | item_id, date | status, views, likes, sold, rating, review count |
| `shopee_reviews` | comment_id | item, model, stars, text, created; **no username or order number** |
| `shopee_keywords` | item_id, keyword, week | search volume, suggested bid, quality score |
| `shopee_order_buyers` | order_id | buyer key |
| `grow_events` | id | name, start, end, kind (double date, payday, other) |
| `grow_alerts` | key | when each alert was sent, so none repeats (added while planning) |
| `shopee_insight_runs` | id | job, part, status, message, times, saved position |

**Buyer key.** HMAC-SHA256 of Shopee's `buyer_user_id` with a new server secret, `SHOPEE_BUYER_HASH_SECRET`. The raw ID is never stored or logged. This table is readable by the service role only; pages get totals through a database function.

**Existing ad tables** (`ad_campaigns`, `ad_spend_entries`, `monthly_ad_spend`, `sku_ad_setups`) are no longer used by the app. Stage 1 leaves them as they are.

## Product rows

Ads belong to a listing, and one listing sells several colours, so profit is shown per product, not per colour.

| Row | SKUs |
|---|---|
| CerviCloud pillow | Cervi-001 |
| CerviCloud pillow case | Cervi-002 |
| LumiCloud eye mask | Lumi-001, Lumi-002 |
| CalmiCloud earplug | Calmi-001, Calmi-002 |
| Kits | every bundle SKU |

Ad spend reaches a row through its listing in `shopee_listing_map`. Kits are sold as options inside the eye mask and earplug listings, so:

- Ignore kits when a listing also sells one main product. All its spend goes to that product. The page notes that kits share these ads.
- A listing that sells only kits gives its spend to Kits.
- A listing with two or more main products, or no mapping, goes on an "Unassigned ads" line, so the total always matches Shopee.

Splitting spend by sales would need the listing saved on every order line, which means changing the order sync. Not in stage 1.

## The eight reports

**1. Real profit per product.** Sales, fees, product cost, ads, profit after ads, and ads as % of sales. Sales, fees and cost use the existing `calculateSalesOrder`; no second formula. Spend is all ad spend on that product's listings. Order fees are Shopee's estimate until an order completes, so the page shows "estimate" while a period holds unfinished orders. Checked: ad top-ups were zero in the fees of 262 recent orders, so ads are not counted twice. The order sync is not changed for this. Instead `daily` reads the shop's automatic top-up setting (off today) and the Profit tab shows a warning if it is ever on, because the fees would then need checking again.

**2. Budget pace alert.** Two triggers. (a) The ad balance covers less than 5 days at the last 7 days' average spend. Automatic top-up is off, so ads stop at zero. (b) A campaign has spent 95% of its daily budget before 18:00. One email per campaign per day for (b), and one per 24 hours for (a).

**3. Restock forecast.** Adds to the existing Restock page: the date stock runs out, and the date to order by for sea and air.

- It uses the rule the dashboard already has, so Today, Products and Restock agree: the average of up to three latest arrivals for that SKU and shipping mode, the current fallback when there are none, plus the existing safety buffer (14 days sea, 7 air).
- It also shows the slowest of those arrivals as a "worst case" order-by date. Recent sea shipments took 35 to 42 days, but earlier ones this year took up to 82.
- It shows the run-out date at the last 28 days' pace as well, because recent sales are faster than the dashboard's average since June (added while planning).
- Incoming stock counts from its expected arrival date, not from today.
- Big sales dates and Ramadan are marked on the timeline. Tim can type an expected uplift to see its effect. It is an on-screen "what if": not saved, and not used in emails.
- The existing restock alert emails stay as they are. The forecast sends none of its own.

**4. Conversion watch.** Orders divided by views per listing, over 30 days. Shopee's view count appears to cover a rolling 30 days; its documentation does not say. The page stays labelled "collecting" until 30 daily readings confirm it. Until then it shows ad clicks to ad orders, which is exact per day. Flag a listing when its 7-day ad conversion is at least 30% below its previous 28 days, with at least 100 clicks in the 7 days.

**5. Keyword radar.** Per listing, Shopee's suggested searches with monthly volume, and whether the words appear in the title. Sorted by volume. New keywords and volume changes of 25% or more are marked after the second week.

**6. Review insights.** Rating per product, review count per week, every review of 3 stars or fewer, and all reviews with text. Topic tags (comfort, size, delivery, material, noise, smell) come from a short Indonesian word list kept in one file. A new review of 3 stars or fewer goes into the next digest.

**7. Repeat buyers.** Share of buyers who ordered again, days between orders, and what the second order contained. Covers synced Shopee orders only (from 4 November 2026), and the page shows that start date.

**8. Campaign recap.** For each event: sales, orders, ads and profit, against the same number of days averaged over the previous 28 non-event days. Events are filled in for every double date (for example 12.12) and payday (25th to the end of the month). 11.11 and 12.12 appear on day one from existing orders.

## What Tim sees

Grow is one new menu item in the Growth group, with four tabs.

```
Grow                                        Shopee only · updated 05:31
[ Profit ]  [ Ads ]  [ Listings ]  [ Customers ]

Last 28 days   v
  Sales 72.6M     Ads 10.1M     Profit after ads 26.1M (estimate)

  Product          Sales    Fees    Cost     Ads     Profit   Ads %
  CerviCloud        ...
  LumiCloud         ...
  CalmiCloud        ...
  Kits              ...

Campaign recap
  12.12   29 orders   sales ...   ads ...   profit ...   vs normal
```

- **Profit:** report 1 and report 8.
- **Ads:** balance and days left, each campaign's spend against budget today, 28-day trend.
- **Listings:** conversion, keywords, reviews.
- **Customers:** repeat buyers.
- **Restock** stays on its own page and gains the forecast.

It uses the dashboard's existing components and look, and works on a phone. Every section shows when its data was last read, and says so plainly when a read failed.

## Emails

- **One morning digest at 08:00, only if something needs action:** new low reviews, new conversion drops, failed reads. Each item is sent once, not every morning. Restock stays in the existing restock emails.
- **Straight away:** ad balance low, or budget used early.
- Uses the existing email sender and recipients.

## Testing

- Unit tests for profit, ad assignment (including a listing that also sells kits), pace, conversion, lead time, event baselines and buyer key.
- A fixed example using the 17 Nov to 14 Dec table above, including the Rp10.06M ad total.
- Job tests: run twice, token expired, one part failing, endpoint outside the allowed list.
- Before release: the sum of campaigns must match Shopee's shop total to within Rp1,000 a day.
- Check the pages in a browser at desktop and phone width.

## Build and release

- New branch from `origin/main`, in its own worktree. The current checkout has unrelated unfinished work and is left alone.
- Order: tables and jobs first, so history starts; then Profit and Ads; then emails; then Listings, Restock and Customers.
- Going live needs Tim's yes: the production database change, the new secret, the scheduled jobs and the deploy.
- To undo: switch off the new scheduled jobs. Order sync does not depend on them.

## Left to the builder

File layout, chart choices, exact wording, indexes, batch sizes and pacing between Shopee calls.
