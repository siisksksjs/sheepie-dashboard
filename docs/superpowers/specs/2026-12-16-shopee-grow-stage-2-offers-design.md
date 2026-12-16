# Shopee Grow, stage 2 part 1: offer check, loss guard, checkout extras

Date: 16 December 2026. Status: approved by Tim on 16 December 2026.

## Why

Most buyers take one item. Offers can raise that, but each one can also lose money, and a finished discount can go unnoticed. On 29 November the "promo lumi" discount ended: eye mask packs of 2 went from Rp426,000 to Rp578,000 while two singles cost Rp436,000, and no pack has been found sold since.

## What gets built

**A. Daily offer check (reads only).** A warning on the page and in the 08:00 email when:

- a discount ends within 3 days with no scheduled one to take over, or ended in the last 14 days and prices went up
- a pack costs more than the same number of singles
- a price is below the safe limit
- the dashboard counts none left and Shopee still sells it, on its own or in a kit

**B. Loss guard.** The lowest safe price for every option on sale: product cost, plus ad cost, divided by what is left after Shopee's fee. The fee is counted at 28%, which covers about 95% of synced orders (the middle order pays 23%). Two prices: with ad cost, and as an extra in an order whose ad is already paid for. Rounded up to Rp1,000. A kit costs what its parts cost now, because the saved kit costs were out of date. Packaging is not included.

**C. Checkout extras (writes, after A and B).** First: a pillow buyer may add an Apricot eye mask for about Rp179,000. Tim approves each offer in the dashboard before it goes to Shopee. Every offer has an end date, a stop button and a record. Afterwards: how many took it and the profit.

## What Tim decided

- Original stage order: bigger baskets before stock sync and flash sales.
- No warning when Shopee lists more stock than the dashboard counts: he sets it to 0 by hand when it runs out. Only "sold out here, still on sale there" remains.

## Approaches

| Approach | Trade-off |
|---|---|
| **One more part in the daily read, one more Grow tab (picked)** | Reuses the safe token, the run log, retries and the email |
| A separate job and page | More to watch and schedule, nothing gained |
| Check only when an offer is made | Would not have caught the ended discount |

## Not in this part

Vouchers, bundle deals, gifts, flash sales and stock changes. A and B never change the shop.

## Build plan (A and B)

1. `lib/grow/offers.ts`: `safePrices(cost, adCost)` and `checkOffers(...)`, pure and tested.
2. `lib/shopee/insights/client.ts`: `listModelPrices()` and `listDiscounts(since)`; three more `get_` endpoints on the allowed list.
3. Migration `20261216000100_add_shopee_offers.sql`: `shopee_model_prices` and `shopee_discounts`, the latest reading only.
4. Daily part `offers`, stored with `saveModelPrices` and `saveDiscounts`, which drop rows the latest reading no longer has. Prices are saved first, so a discount problem never hides a price problem.
5. `lib/grow/offers-query.ts`: `loadOffers(supabase, now)`, used by the Offers tab and the morning email.
6. Offers tab and email section.
7. Read-only check on the real shop, full tests, one fresh review. Then Tim's yes for the tables, then for the push.

## Review focus

- A missing price must fail the read, never look like Rp0.
- A missing product cost must show as missing, never as a safe price of Rp0.
- An ended discount that was replaced must not warn.
- A price reading from another day must not be emailed as today's.
- Listings without options (kits, pillow case) have a price on the listing itself.
