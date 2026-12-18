# Shopee Grow, stage 2: bundle deals

The user said "lets build next one first" on 17 December 2026, after the plan of 16 and 17 December: any 2 for 5% off, any 3 for 10% off, for earplugs and eye masks. This is the last part of stage 2.

## Why

Most orders are one earplug or one eye mask. A voucher rewards a spend, a bundle rewards a second piece: a second colour, or one for a partner.

## What the user can do

- Make a bundle deal in Grow, Offers: the products (they can be mixed), one to three steps ("buy 2: 5% off", "buy 3: 10% off"), how many sets one buyer can get, and the dates.
- Before approving, see the least an order can leave (with the order that does it), and how many recent orders already had enough pieces and so get the discount for nothing.
- Approve, stop and copy it, with a history, like the other offers.
- See the share of orders with enough pieces while it ran and just before.

## Approaches

1. **Its own table, client and form, sharing the sending, stopping and saving steps with vouchers (chosen).** The steps that must never go wrong exist once.
2. Columns on `shopee_extras_offers`. A bundle has no extras or main products, so most columns would be empty.
3. Also fixed prices and rupiah off. Left out: one price for a set is risky when products of Rp88.000 and Rp218.000 can be mixed. Percentages always fit.

## What Shopee does (seen in the shop's own bundle of 2025 and its one order, and in the API documentation)

- Rule type 2 is a percentage. The first step is `min_amount` + `discount_percentage`, the others are `additional_tiers`, three in all. A later step needs more pieces and at least the same discount.
- **It works in sets.** An order of 128 pieces with a step of 3 and a limit of 22 gave 22 sets of 3 at 10% off, and 62 pieces at the normal price. `purchase_limit` is the number of sets.
- The discount comes on top of the shop's own discounted price.
- Every option of a listing counts as a piece, also packs and kits.
- A name has at most 25 letters. The start must be later than now, and it must last at least an hour.
- A product can be in one bundle, and not in an add-on or gift deal at the same time. Shopee refuses it per product in `failed_list`, with the request itself accepted.
- A running bundle is ended, a scheduled one deleted. The documentation shows `additional_tiers` as an object when reading; the shop's real answer is a list.
- **`get_order_detail` gives a price of 0 for every bundle line.** Only `get_escrow_detail` has the real one (`discounted_price` is for the whole line). Its `order_selling_price` is before the bundle discount, `order_discounted_price` after. On 140 recent orders without a bundle both are the same, and the lines add up to them.

## The order sync

Without a change, a bundle sale would be saved for Rp0, with the bundle discount counted as a Shopee fee. So:

- For an order with bundle lines, the price of those lines comes from the escrow details. When that is missing, the order goes to the retry queue instead of being saved for Rp0.
- The Shopee fee is `order_discounted_price` minus the payout. Nothing changes for other orders.

## Rules

- The loss check takes each step with the piece that earns least, as often as the step asks. When that leaves money, more sets or more pieces only add to it. A loss before ads blocks the bundle; a loss on an ad order is a warning.
- Every option of the products needs a product and a cost.
- A product that is in an open checkout extra, gift deal or bundle in the same period blocks the form. The forms for extras and gifts look at bundles too.
- A voucher can be used on top. If both together can lose money, that is a warning on both forms. The check is on the safe side: it takes every piece of the bundle at the step's discount.
- Options that are sold out now give a warning when they would lose money.
- The server checks everything again. Each ID is sent once. What Shopee saved is read back, and anything different is taken off again. A lost answer is "Check in Shopee", as with vouchers.

## Results

From the dashboard's own orders, counting whole days, as with vouchers. Everyone who buys enough pieces gets the discount, so no extra reading from Shopee is needed. The discount itself shows in the Profit tab, because the order lines have the real price.

## Going live

Migration `20261217000200` first, then the code. Both need the user's yes. The first real bundle is the user's to approve. Eye masks are in an add-on deal until 31 December.
