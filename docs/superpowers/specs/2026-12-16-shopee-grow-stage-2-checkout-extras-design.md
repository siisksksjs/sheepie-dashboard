# Shopee Grow, stage 2: checkout extras

Date: 16 December 2026. Tim approved the idea on 16 December, asked to set everything from the dashboard, and said to build it. Follows part C of `2026-12-16-shopee-grow-stage-2-offers-design.md`.

## What Tim can do

- Make an offer from a suggestion, from an old offer, or from scratch: name, main listings, extras with a price each, how many extras per order, start and end.
- See the profit of each extra and the lowest safe price while typing.
- Approve it. Only then does anything go to Shopee.
- Stop it at any time, and read who did what and when.
- See how many buyers of the main product took the extra, and the profit.
- Set the Shopee fee and the packaging cost per order that the safe prices use.

An offer is not edited once sent. Shopee locks most fields of a running one, so Tim stops it and makes a copy.

## Shopee's rules

- The main product is a whole listing, with all its options. Extras are single options.
- A listing can be in one add-on or gift deal at a time. This includes the "buy cervi get calmi" gift deals Tim makes in Seller Centre for live sessions.
- Name up to 25 characters. Start at least 1 hour ahead. At most 6 months. An extra must cost less than its normal price.
- A scheduled deal is deleted, a running one is ended.

## Safety

- The server checks every offer again with the current costs. Nothing below the lowest price for an extra, nothing with an unknown cost.
- One approval makes one deal: the offer's ID is made in the form, so a double click cannot send it twice.
- Sending takes three calls (deal, main listings, extras). Then the deal is read back and compared. Anything wrong: the deal is deleted before it can start, which is why it starts an hour ahead.
- When the outcome is not known (no answer, or the clean-up failed), the offer says "Check in Shopee" and Stop cleans it up.
- Only named endpoints can be called. Writes use the signed-in user's action; the tables cannot be changed from the browser.
- The Shopee token is never refreshed here.

## Measuring

Order details name the deal of each line. A new daily part reads the orders of the last 30 days while there are offers. Profit of an extra is its price, less the order's own share of Shopee fees, less product cost. Cancelled and returned orders are left out.

## Build plan

1. `lib/grow/settings.ts` and fee and packaging in `safePrices`.
2. `lib/grow/extras.ts`: `checkDraft`, `extraProfit`, `suggestOffer`, `summarizeExtras`, `offerStatus`.
3. `lib/shopee/extras/client.ts`: the only code that can write to Shopee promotions.
4. `lib/shopee/extras/publish.ts`: `publishOffer`, `stopOffer`.
5. Migration `20261216000200_add_shopee_extras.sql`: settings, offers, log, sales.
6. Daily part `extras`, `lib/grow/extras-query.ts`, server actions.
7. Offers tab section, form page, settings.

Going live needs Tim's yes for the tables and the push. The first offer is his to approve in the dashboard.

## Review focus

- A timeout after Shopee made the deal: never a forgotten deal at a wrong price.
- A price typed too low, pasted with dots, or sent straight to the server.
- Two people approving or stopping at the same time.
- A deal that starts while it is being stopped.
- Orders with the same option twice, cancelled orders, orders without fees yet.
