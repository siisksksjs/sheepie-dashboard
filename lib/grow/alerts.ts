import type { SupabaseClient } from "@supabase/supabase-js"

import { escapeHtml, sendDashboardEmail } from "@/lib/shopee/alerts"
import { checkAdConversion } from "./conversion"
import { addDays, jakartaDate, jakartaHour } from "./dates"
import { offerStatus, type OfferState } from "./extras"
import { formatMoment, formatPercent } from "./format"
import {
  loadCampaignAdDays,
  loadCampaigns,
  loadListingAdDays,
  loadListingRows,
  loadProducts,
  loadShopAdDays,
  must,
} from "./load"
import { createBoostStore } from "@/lib/shopee/boost/store"
import { LISTING_NAMES, refusalStreak } from "./boost"
import { createFlashStore } from "@/lib/shopee/flash-sales/store"
import { loadOffers } from "./offers-query"
import { balanceIsLow, balanceRunway, budgetUsedEarly } from "./pace"
import { rowLabel } from "./products"
import { formatCurrency } from "@/lib/utils"

const GROW_URL = "https://dashboard.sheepiesleep.com/grow"
const LOW_STARS = 3
/** The first read brings in every old review; only these recent ones are news. */
const REVIEW_NEWS_DAYS = 3
const CONVERSION_QUIET_HOURS = 14 * 24
const BALANCE_QUIET_HOURS = 24
const UNCLEAR_OFFER_QUIET_HOURS = 24
const DAILY_PARTS = ["ads", "listings", "reviews", "buyers", "offers", "extras", "vouchers"]
const PART_LABELS: Record<string, string> = {
  ads: "Ads",
  listings: "Listings",
  reviews: "Reviews",
  buyers: "Buyers",
  offers: "Prices and discounts",
  extras: "Checkout extras",
  vouchers: "Vouchers",
  keywords: "Keywords",
  ads_hourly: "Hourly ad check",
}
/** Slots this close are news; later ones come up in the next mornings. */
const FLASH_NEWS_MS = 24 * 3_600_000
/** The same problem with the same option is told once a week, not for every slot. */
const FLASH_QUIET_HOURS = 7 * 24 - 6
const FLASH_FAILED_RUNS = 3
/** Three hourly boosts missed in a row: listings have gone unboosted for hours. */
const BOOST_FAILED_RUNS = 3
/** Allows for one missed hourly read before the digest mentions it. */
const HOURLY_READ_MAX_AGE_MS = 3 * 3_600_000

export type AlertDeps = { supabase: SupabaseClient; now: () => Date; fetchImpl?: typeof fetch }

/** `quietHours` null means the alert is only ever sent once. */
type Claim = { key: string; quietHours: number | null }
type Email = { subject: string; html: string }
type DigestItem = Claim & { section: "offers" | "reviews" | "conversion" | "reads"; html: string }

function link(tab: string): string {
  const url = `${GROW_URL}?tab=${tab}`
  return `<p><a href="${url}">${url}</a></p>`
}

async function claim(supabase: SupabaseClient, { key, quietHours }: Claim): Promise<boolean> {
  const { data, error } = await supabase.rpc("claim_grow_alert", { p_key: key, p_quiet_hours: quietHours })
  if (error) throw new Error(`Claiming alert failed: ${error.message}`)
  return data === true
}

/** Runs `send` and gives the claims back if it fails, so the next run tries again. */
async function releasingOnFailure(supabase: SupabaseClient, keys: () => string[], send: () => Promise<void>): Promise<void> {
  try {
    await send()
  } catch (sendError) {
    const { error } = await supabase.from("grow_alerts").delete().in("key", keys())
    if (error) console.error(`Grow alert claims could not be released: ${error.message}`)
    throw sendError
  }
}

/** One email for each, so that one that cannot be sent does not hold up the others. */
async function sendEach(due: (Claim & Email)[], deps: AlertDeps): Promise<{ sent: string[] }> {
  const { supabase } = deps
  const sent: string[] = []
  const errors: unknown[] = []
  for (const { key, quietHours, subject, html } of due) {
    if (!(await claim(supabase, { key, quietHours }))) continue
    try {
      await releasingOnFailure(supabase, () => [key], () => sendDashboardEmail({ subject, html }, deps))
      sent.push(key)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 0) throw errors[0]
  return { sent }
}

/** Emails straight away when the ad balance is low or a campaign used its budget early. */
export async function sendPaceAlerts(deps: AlertDeps): Promise<{ sent: string[] }> {
  const { supabase, now } = deps
  const today = jakartaDate(now())
  const hour = jakartaHour(now())
  const [balanceResult, shopDays, campaigns, campaignDays] = await Promise.all([
    supabase.from("shopee_ad_balance").select("balance").order("read_at", { ascending: false }).limit(1).maybeSingle(),
    loadShopAdDays(supabase, addDays(today, -7), addDays(today, -1)),
    loadCampaigns(supabase),
    loadCampaignAdDays(supabase, today, today),
  ])
  if (balanceResult.error) throw new Error(balanceResult.error.message)

  const due: (Claim & Email)[] = []
  const balanceRow = balanceResult.data as { balance: number } | null
  if (balanceRow) {
    const balance = Number(balanceRow.balance)
    const { averagePerDay, daysLeft } = balanceRunway(balance, shopDays.map((day) => Number(day.spend)))
    if (averagePerDay !== null && daysLeft !== null && balanceIsLow(daysLeft)) {
      const days = Math.floor(daysLeft)
      due.push({
        key: "ad_balance",
        quietHours: BALANCE_QUIET_HOURS,
        subject:
          days < 1
            ? "Sheepie: Shopee ad balance lasts less than a day"
            : `Sheepie: Shopee ad balance lasts about ${days} ${days === 1 ? "day" : "days"}`,
        html:
          `<p>The Shopee ad balance is ${formatCurrency(balance)}. Ads cost ${formatCurrency(averagePerDay)} a day ` +
          `over the last 7 days. They stop when the balance reaches zero, so top it up in Shopee.</p>${link("ads")}`,
      })
    }
  }

  const spendToday = new Map(campaignDays.map((row) => [Number(row.campaign_id), Number(row.spend)]))
  for (const campaign of campaigns) {
    const id = Number(campaign.campaign_id)
    const spend = spendToday.get(id) ?? 0
    const budget = Number(campaign.daily_budget)
    if (!budgetUsedEarly({ status: campaign.status, dailyBudget: budget, spendToday: spend }, hour)) continue
    due.push({
      key: `budget:${id}:${today}`,
      quietHours: null,
      subject: `Sheepie: ${campaign.name} used its budget by ${String(hour + 1).padStart(2, "0")}:00`,
      html:
        `<p>${escapeHtml(campaign.name)} has spent ${formatCurrency(spend)} of its ${formatCurrency(budget)} ` +
        `daily budget, so it misses the evening. Raise the budget in Shopee if these ads are profitable.</p>${link("ads")}`,
    })
  }

  return sendEach(due, deps)
}

const SENT = [
  { table: "shopee_extras_offers", key: "extras_unclear", what: "offer", risk: "a wrong price or gift" },
  { table: "shopee_vouchers", key: "voucher_unclear", what: "voucher", risk: "the wrong discount" },
  { table: "shopee_bundles", key: "bundle_unclear", what: "bundle", risk: "the wrong discount" },
]

/** Emails about offers, vouchers and bundles that may be half on Shopee, while someone can still stop them. */
export async function sendUnclearOffers(deps: AlertDeps): Promise<{ sent: string[] }> {
  const now = deps.now()
  const due = await Promise.all(
    SENT.map(async ({ table, key, what, risk }) => {
      const rows = must(
        await deps.supabase
          .from(table)
          .select("id, name, state, created_at, start_at, end_at")
          .in("state", ["sending", "unclear"])
          .gt("end_at", now.toISOString())
          .order("created_at")
      ) as { id: string; name: string; state: OfferState; created_at: string; start_at: string; end_at: string }[]
      return rows
        .filter((row) => offerStatus({ state: row.state, startAt: row.start_at, endAt: row.end_at, createdAt: row.created_at }, now) === "unclear")
        .map((row) => ({
          key: `${key}:${row.id}`,
          quietHours: UNCLEAR_OFFER_QUIET_HOURS,
          subject: `Sheepie: check the ${what} ${row.name} in Shopee`,
          html:
            `<p>${escapeHtml(row.name)} was not sent to Shopee completely. It may still start there with ${risk}, ` +
            `from ${formatMoment(row.start_at)}. Press Stop ${what} to clean it up.</p>${link("offers")}`,
        }))
    })
  )
  return sendEach(due.flat(), deps)
}

async function findLowReviews(
  supabase: SupabaseClient,
  now: Date,
  productName: (itemId: number) => string
): Promise<DigestItem[]> {
  const rows = must(
    await supabase
      .from("shopee_reviews")
      .select("comment_id, item_id, stars, body")
      .lte("stars", LOW_STARS)
      .gte("created_at", new Date(now.getTime() - REVIEW_NEWS_DAYS * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
  ) as { comment_id: number; item_id: number; stars: number; body: string | null }[]
  return rows.map((row) => ({
    section: "reviews",
    key: `review:${row.comment_id}`,
    quietHours: null,
    html:
      `${escapeHtml(productName(Number(row.item_id)))}, ${row.stars} ${row.stars === 1 ? "star" : "stars"}: ` +
      (row.body ? escapeHtml(row.body) : "no text"),
  }))
}

async function findConversionDrops(
  supabase: SupabaseClient,
  today: string,
  productName: (itemId: number) => string
): Promise<DigestItem[]> {
  const yesterday = addDays(today, -1)
  const byListing = await loadListingAdDays(supabase, addDays(today, -35), yesterday)
  return [...byListing].flatMap(([itemId, listingDays]): DigestItem[] => {
    const { recent, before, dropped } = checkAdConversion(listingDays, yesterday)
    if (!dropped) return []
    return [
      {
        section: "conversion",
        key: `conversion:${itemId}`,
        quietHours: CONVERSION_QUIET_HOURS,
        html:
          `${escapeHtml(productName(itemId))}: ad clicks that became an order went from ` +
          `${formatPercent(before)} to ${formatPercent(recent)} in the last 7 days. Check its price, photos and stock.`,
      },
    ]
  })
}

async function findOfferProblems(supabase: SupabaseClient, now: Date): Promise<DigestItem[]> {
  const today = jakartaDate(now)
  try {
    const { warnings, readAt } = await loadOffers(supabase, now)
    // Without a reading from today, findFailedReads says so instead.
    if (!readAt || jakartaDate(new Date(readAt)) !== today) return []
    return warnings.map(({ key, quietHours, text }) => ({ section: "offers", key, quietHours, html: escapeHtml(text) }))
  } catch (error) {
    // The other news still goes out.
    const reason = error instanceof Error ? error.message : "unknown error"
    return [
      {
        section: "reads",
        key: `failed:offer_check:${today}`,
        quietHours: null,
        html: `${PART_LABELS.offers}: the check failed (${escapeHtml(reason)})`,
      },
    ]
  }
}

/** Options Shopee refused or that were left out, and slots that could not be booked, of the next day. */
async function findFlashProblems(supabase: SupabaseClient, now: Date): Promise<DigestItem[]> {
  const store = createFlashStore(supabase)
  if (!(await store.settings()).enabled) return []
  const items: DigestItem[] = []
  const add = (key: string, html: string) => {
    if (!items.some((item) => item.key === key)) items.push({ section: "offers", key, quietHours: FLASH_QUIET_HOURS, html })
  }
  for (const session of await store.sessions(now)) {
    if (session.start <= now || session.start.getTime() > now.getTime() + FLASH_NEWS_MS) continue
    if (session.state === "failed") add(`flash:slot:${session.message}`, `Flash sale at ${formatMoment(session.start.toISOString())} was not booked. ${escapeHtml(session.message ?? "")}`)
    if (session.state !== "booked") continue
    for (const item of session.items) {
      if (item.result === "on" || !item.reason) continue
      add(`flash:${item.modelId}:${item.reason}`, `Flash sale: ${escapeHtml(item.label)} was not put in. ${escapeHtml(item.reason)}`)
    }
  }
  const failed = await store.failedRunsInARow()
  if (failed >= FLASH_FAILED_RUNS) {
    const runs = must(
      await supabase.from("shopee_flash_runs").select("message").eq("status", "failed").order("started_at", { ascending: false }).limit(1)
    ) as { message: string | null }[]
    items.push({
      section: "reads",
      key: `failed:flash_sales:${jakartaDate(now)}`,
      quietHours: null,
      html: `Daily flash sales: the hourly booking failed ${failed} times in a row (${escapeHtml(runs[0]?.message ?? "no reason given")})`,
    })
  }
  return items
}

/** Boosting that keeps failing, once a day. */
async function findBoostProblems(supabase: SupabaseClient, now: Date): Promise<DigestItem[]> {
  const store = createBoostStore(supabase)
  const settings = await store.settings()
  if (!settings.enabled) return []
  const runs = await store.recentRuns()
  const items: DigestItem[] = []
  const firstOther = runs.findIndex((run) => run.status !== "failed")
  const failed = firstOther === -1 ? runs.length : firstOther
  if (failed >= BOOST_FAILED_RUNS) {
    items.push({
      section: "reads",
      key: `failed:auto_boost:${jakartaDate(now)}`,
      quietHours: null,
      html: `Auto boost: boosting failed ${failed} times in a row (${escapeHtml(runs[0].message ?? "no reason given")})`,
    })
  }
  for (const itemId of settings.itemIds) {
    const streak = refusalStreak(runs, itemId)
    if (streak.count < BOOST_FAILED_RUNS) continue
    items.push({
      section: "reads",
      key: `failed:auto_boost:${itemId}:${jakartaDate(now)}`,
      quietHours: null,
      html: `Auto boost: Shopee refused ${escapeHtml(LISTING_NAMES[itemId] ?? `listing ${itemId}`)} ${streak.count} times in a row (${escapeHtml(streak.reason ?? "no reason given")})`,
    })
  }
  return items
}

async function findFailedReads(supabase: SupabaseClient, now: Date): Promise<DigestItem[]> {
  const today = jakartaDate(now)
  const runs = must(
    await supabase
      .from("shopee_insight_runs")
      .select("id, part, status, message, started_at")
      .eq("run_date", today)
      .order("id", { ascending: false })
  ) as { id: number; part: string; status: string; message: string | null; started_at: string }[]
  const isRecent = (run: { started_at: string }) => now.getTime() - Date.parse(run.started_at) <= HOURLY_READ_MAX_AGE_MS
  const isMonday = new Date(`${today}T00:00:00Z`).getUTCDay() === 1
  const expected = [...DAILY_PARTS, ...(isMonday ? ["keywords"] : []), "ads_hourly"]
  return expected
    .filter((part) => !runs.some((run) => run.part === part && run.status === "ok" && (part !== "ads_hourly" || isRecent(run))))
    .map((part) => {
      const last = runs.find((run) => run.part === part)
      let reason = "it did not run today"
      if (last?.status === "ok") reason = "it stopped running"
      else if (last) reason = last.message ?? "it was cut off before it finished"
      const effect = part === "ads_hourly" ? ". The ad balance and budget emails do not work until this does." : ""
      return {
        section: "reads",
        key: `failed:${part}:${today}`,
        quietHours: null,
        html: `${PART_LABELS[part] ?? part}: ${escapeHtml(reason)}${effect}`,
      }
    })
}

const SECTIONS: { key: DigestItem["section"]; title: string; tab: string }[] = [
  { key: "offers", title: "Prices and discounts to check", tab: "offers" },
  { key: "reviews", title: "New reviews of 3 stars or fewer", tab: "listings" },
  { key: "conversion", title: "Fewer ad clicks are becoming orders", tab: "listings" },
  { key: "reads", title: "Shopee data that could not be read today", tab: "profit" },
]

/** One morning email with everything new that needs a look. Sends nothing when there is nothing. */
export async function sendMorningDigest(deps: AlertDeps): Promise<{ sent: boolean; items: number }> {
  const { supabase } = deps
  const now = deps.now()
  const today = jakartaDate(now)
  const { bundleSkus } = await loadProducts(supabase)
  const listingRow = await loadListingRows(supabase, bundleSkus)
  const productName = (itemId: number) => {
    const row = listingRow.get(itemId)
    return row ? rowLabel(row) : `Listing ${itemId}`
  }

  const found = (
    await Promise.all([
      findOfferProblems(supabase, now),
      findLowReviews(supabase, now, productName),
      findConversionDrops(supabase, today, productName),
      findFailedReads(supabase, now),
      findFlashProblems(supabase, now).catch((error: unknown): DigestItem[] => [
        {
          section: "reads",
          key: `failed:flash_check:${jakartaDate(now)}`,
          quietHours: null,
          html: `Daily flash sales: the check failed (${escapeHtml(error instanceof Error ? error.message : "unknown error")})`,
        },
      ]),
      findBoostProblems(supabase, now).catch((error: unknown): DigestItem[] => [
        {
          section: "reads",
          key: `failed:boost_check:${jakartaDate(now)}`,
          quietHours: null,
          html: `Auto boost: the check failed (${escapeHtml(error instanceof Error ? error.message : "unknown error")})`,
        },
      ]),
    ])
  ).flat()
  const items: DigestItem[] = []
  await releasingOnFailure(supabase, () => items.map((item) => item.key), async () => {
    for (const item of found) {
      if (!(await claim(supabase, item))) continue
      items.push(item)
    }
    if (items.length === 0) return
    const html = SECTIONS.map(({ key, title, tab }) => {
      const lines = items.filter((item) => item.section === key).map((item) => `<li>${item.html}</li>`)
      return lines.length > 0 ? `<h3>${title}</h3><ul>${lines.join("")}</ul>${link(tab)}` : ""
    }).join("")
    const subject = `Sheepie this morning: ${items.length} ${items.length === 1 ? "thing" : "things"} to check`
    await sendDashboardEmail({ subject, html }, deps)
  })
  return { sent: items.length > 0, items: items.length }
}
