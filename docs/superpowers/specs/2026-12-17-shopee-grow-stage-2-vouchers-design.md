# Shopee Grow, stage 2: vouchers

The user said "Yes, vouchers" on 17 December 2026, after the proposal of 16 December: a "spend more, save" voucher for earplug and eye mask buyers first, plus pillow, hidden-code and live vouchers. Bundle deals come later.

## Why

In 90 days, 443 of 611 Shopee orders were about the price of one earplug (Rp88.000) or one eye mask (Rp218.000). A voucher from Rp300.000 gives those buyers a reason to add the second product (together Rp306.000).

## What the user can do

- Make a voucher in Grow, Offers: the products (or the whole shop), an amount or a percentage with a maximum, the lowest spend, who sees it (everyone, only in a live, only with the code), how many times it can be used, and the dates.
- Before approving, see the least an order with the voucher can leave (with the basket that does it), how many recent orders already spent this much and so get the discount for nothing, and the most the voucher can cost in total.
- Approve, stop and copy it, with a history, like the other offers.
- See how often it was used, and the share of orders that reached the lowest spend while it ran and just before.

## Approaches

1. **Its own table, client and form, next to checkout extras, sharing the loss check and error handling (chosen).** A voucher has no extras, prices per option or overlap rule, and has fields of its own.
2. More columns on `shopee_extras_offers`. Less code at first, but most columns would be empty for one kind or the other.
3. Only a link to Seller Centre. No loss check and no results.

## What Shopee does (checked on real orders and the API documentation)

- A voucher is for the whole shop (type 1) or for listings (type 2, all options count). Reward 1 is an amount, 2 a percentage with a maximum. Coins are left out.
- `display_channel_list`: `[1]` everyone, `[4]` live, empty means hidden. Hidden vouchers read back without the field.
- The code is 1 to 5 letters or digits. Shopee puts the shop's own letters in front (`SHEE` + `P12`), and replaces the code of a live voucher. So the code is read back and shown, not compared.
- It can start at once, must last at least an hour and at most 3 months. Running vouchers are ended, scheduled ones deleted. Empty lists are `null`.
- **Vouchers stack with gift deals**: 12.12 orders had both. Only one voucher of the shop fits in an order.
- **The fee is taken from the price after the voucher** (commission of 83.300 on 838.000 with 5.000 off). So what is left is (spend − voucher) × (1 − fee) − costs.
- `get_voucher` gives `current_usage`. New-buyer, returning-buyer and follower vouchers cannot be made with this endpoint.

## Rules

- The loss check of gift deals moves to `lib/grow/baskets.ts` and takes a discount that depends on the spend. It looks at every mix of packs, kits and singles that reaches the lowest spend, with packaging. A loss before ads blocks the voucher; a loss on an ad order is a warning.
- Every option of the chosen products needs a product and a cost.
- A running gift deal with the same products in the same period is counted on top. If both together can lose money, that is a warning on the voucher form and on the gift form.
- A running checkout extra is checked the same way: its lower price can help a buyer reach the lowest spend. That is a warning on both forms. (Assumes Shopee counts extras towards the lowest spend.)
- Options that are sold out now are a warning too, because they can come back while the voucher runs.
- The lowest spend is at most Rp20.000.000 and above the discount. For a percentage, the maximum is at least what the lowest spend gives.
- The server checks everything again. Each ID is sent once. What Shopee saved is read back, and anything different is taken off again.
- When Shopee's answer gets lost and the voucher does not show up, it is "Check in Shopee", not "Not sent": it can appear late and works at once. Stop only believes it was never made after 10 minutes. The form gets a new ID only when nothing is left on Shopee.

## Results

Read every morning as a new daily part, `vouchers`: how often each one was used. The share of orders that reached the lowest spend comes from the dashboard's own orders, counting whole days, with the same number of days before as a comparison (only after 3 days, because shorter ones say little).

## Going live

Migration `20261217000100` first, then the code. Both need the user's yes. The first real voucher is the user's to approve.
