# Shopee Grow, stage 2: gift deals

Date: 16 December 2026. Tim said yes to gift deals next. Builds on `2026-12-16-shopee-grow-stage-2-checkout-extras-design.md`.

## How Tim uses gifts today

Five gift deals made by hand in Seller Centre, all the same shape: buy the CerviCloud pillow (or two eye masks), spend at least Rp400.000 to Rp800.000, get one Calmi. They run 3 to 8 hours, on payday, double dates and live sessions.

## What Tim can do

- Make a gift deal: name, main listings, lowest spend, one or more gifts to choose from, start and end.
- See what a gift costs, and the least an order with the gift can leave, before and after ads, with the basket that does it.
- Approve, stop, copy, and read the history, as with checkout extras.
- See how many of the orders that spent enough got the gift, and what the gifts cost.

A buyer gets one gift per order, as in all five deals so far.

## Rules

- A gift deal is an add-on deal with `promotion_type` 1, a lowest spend and gifts at Rp0. It is stored as an offer with `min_spend`; an offer without it is a checkout extra.
- A gift needs a known product cost. So does every option of the main products, and each must be linked to a product. No order that reaches the lowest spend may lose money before ads, also not a mix of packs, kits and singles, with packaging counted. With ads counted, losing money is a warning, not a refusal.
- Everything in the "Safety" part of the checkout extras design holds. The lowest spend, the number of gifts and the Rp0 price are read back and compared too.
- The lowest spend is at most Rp20.000.000, to catch extra zeros.
- No dates are filled in: a gift deal is for a moment Tim picks.

## Approaches

1. One offer type with an optional lowest spend (chosen): same tables, sending, clean-up, emails and results.
2. Separate tables and code for gifts: twice the code that can write to Shopee.

## Not included

More than one gift per order, spending levels, stopping an offer for a live session and starting it again afterwards.

## Build plan

1. Migration `20261216000300_add_shopee_gifts.sql`: `min_spend` on `shopee_extras_offers`.
2. `lib/grow/extras.ts`: `minSpend` in `Draft`, gift rules in `checkDraft`, `smallestOrder`, `suggestGift`. Fee share moves into the catalog.
3. `client.ts` and `publish.ts`: make and compare gift deals.
4. `service.ts`, `store.ts`, `extras-query.ts`: carry `minSpend`.
5. Shared form parts, gift form at `/grow/gifts/new`, list and results.

Going live needs Tim's yes for the new column and the push. The first real gift deal is his to approve.

## Review focus

- A gift sent with a price, or an extra sent for free.
- A lowest spend typed too low, or far too high.
- A main listing with packs or kits: the smallest order is not always the cheapest option.
- Old offers without a lowest spend.
- Copying a gift deal into the extras form and the other way around.
