# Shopee Grow, stage 3: daily shop flash sales

Asked for by the user on 18 December 2026: "join every slot every day for single product sku, not kit, and only set discount 100 perak … i want automatically". This is the first part of stage 3.

## Why

The user wants two things from it: the "Flash Sale" label on the products, and a better spot in search. Between 27 November and 12 December they made 24 shop flash sales by hand in Seller Centre, the same way each time. It stopped because doing it by hand every slot is too much work. Those 24 got 3 clicks in all, so whether it pays is not known yet. The dashboard shows what each slot got, so the user can judge after a couple of weeks.

Shopee does not say whether a shop flash sale ranks higher in search. What it does show: a flash sale tag on the product, and a flash sale row on the shop page.

## What the user decided

- Every shop flash sale slot, every day. Normally three a day (00:00–12:00, 12:00–18:00, 18:00–24:00 Jakarta); big days such as 12.12 have more.
- Single products only: the "Single" option of the CalmiCloud earplug, of the LumiCloud eye mask (Apricot and Blue) and the CerviCloud pillow. No kits (Silence & Darkness, DeepSleep, Night Comfort, Silent Comfort) and no packs (Bundle of 2, 3, 4).
- On Shopee these are the options whose own name (the last part, after any colour) is "Single": earplug 307549315765 (original Rp108.000, now Rp88.000), eye mask Apricot 292953005422 and Blue 292953005431 (Rp289.000, now Rp218.000), pillow 435804255043 (Rp1.399.000, now Rp838.000), read on 18 December.
- The price is Rp100 below what the buyer pays without the flash sale. Earplug Rp88.000 → Rp87.900, eye mask Rp218.000 → Rp217.900, pillow Rp838.000 → Rp837.900.
- Flash sale stock 1 per option.
- Fully automatic: no approval per slot.
- How far ahead: about one day (approach A below).

## Approaches

- **A. Rolling, about a day ahead, every hour (chosen).** Each hour the dashboard makes sure every slot that starts in the next 36 hours is booked, at that hour's prices, and checks the booked slots that have not started. Prices are never older than an hour, and a failed hour is caught up by the next one.
- B. Every open slot for 7–10 days, once a morning. Survives outages, but one price change leaves wrong prices on dozens of bookings.
- C. Each slot an hour or two before it starts. Always fresh, but a late or failed run loses the slot, because a slot that has started cannot be booked.

## What Shopee does (API documentation, and read-only calls on the shop on 18 December)

- `get_time_slot_id(start_time, end_time)` lists slots; they open about 10 days ahead (32 slots up to 28 December). Only a slot whose start is later than now can be booked.
- `create_shop_flash_sale(timeslot_id)` makes one shop flash sale for a slot. A second one for the same slot is refused (`shop_flash_sale_already_exist`).
- `add_shop_flash_sale_items(flash_sale_id, items)`: per listing `item_id`, `purchase_limit` (0 = none) and `models` [{`model_id`, `input_promo_price`, `stock`}]. The request can be accepted while single options are refused: `failed_items` with `err_msg` and `unqualified_conditions`.
- `get_shop_flash_sale_items` reads back each option: price, campaign stock, status (1 enabled, 4 rejected by Shopee, 5 rejected by hand) and the reason.
- `get_shop_flash_sale_list(type, start_time, end_time, offset, limit)` gives every session with `click_count` and `remindme_count`.
- An upcoming session can be deleted (`delete_shop_flash_sale`); a running one cannot, but it can be switched off (`update_shop_flash_sale` status 2). The price of an enabled option cannot be changed; it can be switched off, and a switched-off option can get a new price and be switched on again (`update_shop_flash_sale_items`).
- The shop's rules (`get_item_criteria`): for the shop's categories at least 5% off, at most 99% off, flash stock 1 to 350, "lower than the lowest price of the last 7 days", no limit on how often a product repeats. Shopee measures the discount from the original price (earplug Rp108.000, eye mask Rp289.000), so Rp100 below the sale price is 19% and 25% off. In all 24 hand-made sessions every option was accepted, also the same price in back-to-back slots, so the 7-day rule has not blocked a repeat.
- Unknown until it happens: whether Shopee accepts a product that is also in an add-on deal (the eye masks and the pillow are in one until 31 December) or in a bundle deal. If it refuses, the reason shows (see Problems).

## The price

The flash price is Rp100 below the lowest price the option has during the slot **without any flash sale**:

- the price of a Shopee discount promotion of the shop that runs during any part of the slot, else
- the option's original price.

Shopee's "current price" is not used for this: during the shop's own flash sale it is the flash price, and every new booking would go another Rp100 down. Discounts and original prices are read live from Shopee in the same hour, read-only, with the readers the morning read already has.

Guards, each per option; a failed guard leaves that option out of the slot:

- The flash price is not below the option's lowest safe price for an ad order (as on the Offers tab). When the ad cost is not known (fewer than 10 ad orders), the lowest safe price without ads is used. Only an unknown product cost leaves the option out. *(Builder's call: the flash price is always just Rp100 below the normal price, so this guard only matters when a price is set wrong; leaving out every listing with few ad orders would quietly book almost nothing.)*
- The flash price is at least Shopee's minimum discount below the original price (5% for the shop's categories, read from `get_item_criteria` once a day). This only fails when no discount promotion runs: then Rp100 off the original price is too little for Shopee. The option is left out with that reason ("no discount promotion runs, so Rp100 off is less than Shopee's 5%"), instead of being refused by Shopee every slot. The shop's three discount promotions (promo calmi, Promo Cervi, promo lumi) run until May 2027. *(Builder's call.)*
- Shopee stock is at least 1.
- The listing and option still exist and are not kits or packs.

## Each hour

1. If flash sales are switched off: nothing is booked.
2. Book: every slot that starts between 10 minutes and 36 hours from now, that the dashboard has not booked yet, and that has no session made in Seller Centre (those are left alone). Create the session, add the options that pass the guards, read the session back.
3. Read back and compare: each option's price, stock and status against what was sent. An option that differs is switched off on Shopee and shown as a problem. An option Shopee refused keeps Shopee's reason.
4. Check booked slots that have not started: if an option's flash price is no longer Rp100 below the price without a flash sale (the user changed a price or a discount), delete the session and book it again with the right prices. A slot that starts within 10 minutes is not rebooked; a wrong option there is switched off.
5. Check running slots: an option whose flash price is now higher than its price without the flash sale is switched off.
6. Results: clicks and reminders of the sessions of the last 14 days, and whether each option's 1 piece sold.

Nothing here refreshes the Shopee token. When the token, Shopee or the database fails, the hour stops and the next hour tries again.

A session made by the dashboard whose answer was lost (the request went out, no answer came) is found in the next hour by its slot, because the dashboard notes the slot before it asks, and is then treated as its own.

## In Grow, Offers

A "Daily flash sales" section:

- The switch, off at first. Turning it on books from the next hour. Turning it off deletes the dashboard's sessions that have not started and switches off the running one; sessions made in Seller Centre are never touched.
- The options in it, each with its price now, its flash price and its stock. The four single options are on by default; each can be taken out.
- The next booked slots, with each option's state: booked, refused (Shopee's reason), left out (which guard).
- The last 14 days: slots run, clicks, reminders, pieces sold at the flash price.

## Problems

- A refusal, a left-out option, or an hour that failed three times in a row goes into the 08:00 morning email (which needs `RESEND_API_KEY` and `EMAIL_FROM` in Vercel first) and shows in the section.
- The offer check and the price columns elsewhere read Shopee's current price, which is the flash price while a session runs. The offer check must not report the user's own flash price as a price problem.

## Calls made while writing this (not decided by the user)

- The hourly job has its own route and its own list of allowed Shopee write calls, apart from the read-only morning read. It runs at minute 40, away from the order sync (every 15 minutes) and the hourly ads read (minute 20).
- The switch, the chosen options, the Rp100 and the stock of 1 are stored in one settings row; each session and each option's result in their own rows, with the same "who did what" log as the other offers.
- Purchase limit 1 per buyer, which with a stock of 1 changes nothing.
- The offer check skips an option whose current price is the dashboard's own flash price for a running session.
- "Pieces sold" is the flash stock that was used, read from Shopee, not matched to orders.

## Not in this part

Other products or kits, a discount other than Rp100, more than 1 stock, Shopee's own flash sales and campaigns (no endpoint), and big-date planning. The Rp100 and the stock of 1 are kept as settings with these defaults, so they can change later without code.

## Going live

1. A migration for the tables (the user's yes).
2. The code (the user's yes).
3. A migration that schedules the hourly job (the user's yes).
4. The user turns the switch on in Grow. The first booked slot and its read-back are checked on Shopee, read-only.

## Changes after the independent review

- When Shopee refuses a slot's products as a whole, the empty session is deleted and the slot is tried again next hour; the other slots go on.
- The run reads the switch before each booking. A run that finds the switch off takes off any of the dashboard's sessions still on Shopee, so switching off during a run leaves nothing behind.
- A session found in a slot whose answer was lost is only adopted when it holds nothing but the chosen options; otherwise it is a Seller Centre session and is left alone.
- An upcoming session is deleted and booked again only when a flash price changes. An option that may no longer go in (no stock, below its safe price, taken out of the switch) is only switched off in that session.
- Results are read only from sessions still booked.
- Slots are asked for from a minute after the moment of asking.
