# Shopee Grow: auto boost (Naikkan Produk), short design

Approved by the user on 2026-12-19 ("yes, build it hourly").

## Why

The user presses Naikkan Produk by hand on the three single listings to keep them near the top of
the shop and of search. They want it done for them, every 4 hours, every day, and cheaply.

## What

- Listings: the three single listings, never the kits.
  - CalmiCloud Earplug, item 40426532493
  - LumiCloud Eye Mask, item 55952823103
  - CerviCloud Pillow, item 25697801158
- Shopee rules (public docs, checked on the shop read-only):
  - `v2.product.boost_item`: 1 to 5 listings per call; a boost lasts 4 hours. Answer:
    `failure_list` (item_id, failed_reason) and `success_list.item_id_list`.
  - `v2.product.get_boosted_list`: listings boosted now, with `cool_down_second`, the
    seconds until each can be boosted again.
  - At most 5 listings are boosted at the same time.
- One run every hour at minute 5 (pg_cron `5 * * * *`, away from the order sync at 0/15/30/45,
  the ads read at 20 and flash sales at 40).
  1. Switch off: note the run as off. No Shopee call.
  2. Not connected (token not usable): failed. It never refreshes the token.
  3. Read the boosted list. Each chosen listing that is not in it is due now. A listing whose
     cool-down ends within 4 minutes is waited for (until 1 second past its end), then boosted.
     Others are left: still boosted.
  4. Boost the due listings in one call. Note which were boosted and which Shopee refused, with
     its reason.
  - Status: failed only when the run broke (not connected, Shopee down). A refusal is noted per
    listing and does not fail the run, so one listing Shopee keeps refusing cannot hide that the
    others are being boosted. The 08:00 email says so after 3 failed runs in a row, and names a
    listing Shopee refused 3 runs in a row, once a day each.
- Grow, Listings tab: an Auto boost section.
  - A switch, off until the user turns it on, and a tick box per listing (at least one).
  - Per listing: last boosted, next boost (last boosted + 4 hours) and, while it is chosen and
    Shopee keeps refusing it, Shopee's latest reason and how many runs in a row.
  - The last run and failures in a row.
  - Turning on boosts nothing by itself: the next run at minute 5 does.

## Safety

- The boost client may call only `boost_item` and `get_boosted_list`.
- Only the three single listings can be chosen; the switch refuses any other id.
- Nothing about prices, stock or listing content is touched.

## Approaches

- Every 10 minutes: at most 10 minutes of lost boost per cycle, 144 runs a day. Rejected by the
  user as more than needed.
- Hourly, with a short wait for a cool-down that ends within 4 minutes (chosen): 24 runs a day. Each
  boost lands about a second after the last one ended, so the boost time creeps later by a few
  seconds every 4 hours; after a few weeks it passes the 4-minute window, that boost waits until the
  next hour (losing up to an hour once), and the cycle starts over. A missed boost waits at most an
  hour.
- Every 4 hours only: cheapest, but one missed boost costs up to 4 hours.

## Left to the builder

Table and file names, the exact wait margin (a few seconds past the cool-down), page layout
within the Listings tab, keeping the run log small.
