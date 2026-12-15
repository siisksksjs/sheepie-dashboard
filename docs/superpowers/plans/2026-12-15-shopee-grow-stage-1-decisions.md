# Grow stage 1: decisions made while building

The plan is in `2026-12-15-shopee-grow-stage-1.md`. This lists every choice it did not settle, what each costs if it is wrong, and what was left for later.

## Decisions

| Area | Decision | Cost if wrong |
|---|---|---|
| Profit | A gap under Rp1,000 a day between Shopee's shop ad total and its campaigns counts as rounding | Ad total off by less than Rp1,000 |
| Profit | June to October 2026 has about Rp1.72M of ad spend under no listed campaign; it shows as "Unassigned ads" | Per-product ad cost slightly low in those months; totals are right |
| Sale days | Days without ad data are left out, and the card says how many are missing | None |
| Ads | "Sales from ads" is Shopee's broad count: anything bought after an ad click | Direct sales are stored too and can be shown instead |
| Ads | The Ads tab shows the hourly and daily reads separately | None |
| Reading | The hourly job also re-reads campaign settings, so budget changes count | A few extra calls an hour |
| Reading | A missing or empty list from Shopee is a failed read, never "no data" | A failed read to look at |
| Reading | Buyers fail when 3 or more orders all come back without a buyer | One failed read to look at |
| Reading | Reviews stop at the first page with nothing new, once one full read is finished (checked live: newest first) | None |
| Reading | A long first read saves its position even when it fails halfway | None |
| Reading | Skipped and cut-off reads show as failed on the page | None |
| Emails | The morning email also reports a read that never ran, and an hourly ad check with no success in 3 hours | One extra line a day |
| Emails | "Used its budget by HH:00" names the next full hour | None |
| Listings | No view rate for a listing without one clear product, or one that shares its product | Those listings show ad conversion only |
| Restock | Sale days are listed with dates, not drawn on a timeline | A timeline can be added |
| Restock | Products that can wait are folded behind a button | One extra click |
| Restock | If the forecast fails, the Restock page still opens and says so | None |
| Restock | A shipment without a shipping mode is taken to be on the slower route | Its date may be too late |
| Testing | Screens were checked with made-up data in a stand-in database, because old migrations share version numbers and cannot be replayed locally | Real database filters are first used on the first production run |
| Testing | The Postgres test has its own setting, `TEST_INSIGHTS_DATABASE_URL` | None |
| Build order | Listings and Customers were built and committed together | None |

The final review also set these aside, and they stand: "This month" on the 1st shows today so far; a second order on the same day counts as a repeat; fees the order sync could not fetch count as zero (existing behaviour); order sync problems are reported by its own emails; Shopee calls have no time limit of their own (a cut-off run shows as failed).

## Check on the first production run

- Orders without a buyer are found (`is.null` on an embedded table).
- The daily job finishes while order sync keeps succeeding every 15 minutes, also right after a token refresh.

## Left for later (small)

1. The Monday keyword read has no second try. The morning email says when it failed.
2. The eye mask view rate leaves out kits bought in the same listing, so it can read low.
3. A campaign removed in Shopee can keep its last status, such as "Running".
4. Shopee may add orders to a click up to 7 days later, so a conversion drop can look larger than it is.
5. Conversion emails name the product, not the exact listing.
6. If review reads fail for more than 3 days, low reviews from that gap show on the page but are not emailed.
7. The dashboard's older "usual speed" leaves out sales after 07:00 today, so it is very slightly low. The new 28-day speed does not.
