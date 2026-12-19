import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { createClient } from "@/lib/supabase/server"
import type { AdDay } from "@/lib/shopee/insights/client"
import type {
  GrowEventRow,
  ShopeeAdShopDailyRow,
  ShopeeKeywordRow,
  ShopeeListingDailyRow,
  ShopeeReviewRow,
} from "@/lib/types/database.types"
import { checkAdConversion, viewConversion, type ConversionCheck, type ViewConversion } from "./conversion"
import { addDays, daysInclusive, jakartaDate, mondayOf, type Period } from "./dates"
import { buildRecap, type DayTotals, type GrowEvent, type Recap } from "./events"
import { compareKeywords, keywordInTitle, type KeywordChange } from "./keywords"
import {
  loadCampaignAdDays,
  loadCampaigns,
  loadListingAdDays,
  loadListingRows,
  loadOrders,
  loadProducts,
  loadShopAdDays,
  must,
  type DatedOrder,
} from "./load"
import { loadExtras, type Extras } from "./extras-query"
import { loadAutoBoost, type AutoBoost } from "./boost-query"
import { loadFlashSales, type FlashSales } from "./flash-sales-query"
import { loadOffers, type Offers } from "./offers-query"
import { balanceRunway } from "./pace"
import { PRODUCT_ROWS, rowForSku, rowLabel, type ProductRowKey } from "./products"
import { buildProfit, type ProfitReport } from "./profit"
import { reviewTopics, type ReviewTopic } from "./reviews"
import { checkRoas, type RoasCheck } from "./roas"
import { loadVouchers, type Vouchers } from "./vouchers-query"

const RECAPS = 6
/** Enough ordinary days before the oldest shown event: 28, plus the sale days skipped among them. */
const RECAP_LEAD_DAYS = 60
const AD_WINDOW_DAYS = 28
/** Shopee's view count appears to cover the last 30 days. */
const VIEW_WINDOW_DAYS = 30
/** Long enough to find 30 readings even when some days failed. */
const READING_DAYS = 60
const CONVERSION_DAYS = 35
const KEYWORD_WEEKS = 5
const REVIEW_WEEKS = 12
/** The route stops at 5 minutes, so a longer "running" was cut off. */
const CUT_OFF_MS = 10 * 60_000

export type Freshness = { lastOk: string | null; lastFailed: { at: string; message: string } | null }

/** The last good read of each part, and any failure since. Skipped and cut-off reads count as failures. */
export async function getFreshness(parts: string[], now = new Date()): Promise<Record<string, Freshness>> {
  const supabase = await createClient()
  const latest = async (part: string, statuses: string[]) =>
    must(
      await supabase
        .from("shopee_insight_runs")
        .select("id, status, message, started_at, finished_at")
        .eq("part", part)
        .in("status", statuses)
        .order("id", { ascending: false })
        .limit(5)
    ) as { id: number; status: string; message: string | null; started_at: string; finished_at: string | null }[]

  const entries = await Promise.all(
    parts.map(async (part): Promise<[string, Freshness]> => {
      const [good, bad] = await Promise.all([latest(part, ["ok"]), latest(part, ["failed", "skipped", "running"])])
      const ok = good[0]
      const failed = bad.find(
        (run) =>
          run.id > (ok?.id ?? 0) &&
          (run.status !== "running" || now.getTime() - Date.parse(run.started_at) > CUT_OFF_MS)
      )
      return [
        part,
        {
          lastOk: ok?.finished_at ?? null,
          lastFailed: failed
            ? {
                at: failed.finished_at ?? failed.started_at,
                message:
                  failed.status === "running"
                    ? "The read was cut off before it finished"
                    : (failed.message ?? "Unknown error"),
              }
            : null,
        },
      ]
    })
  )
  return Object.fromEntries(entries)
}

function dailyTotals(
  orders: DatedOrder[],
  adDays: ShopeeAdShopDailyRow[],
  bundleSkus: ReadonlySet<string>
): Map<string, DayTotals> {
  const byDate = new Map<string, DatedOrder[]>()
  for (const order of orders) byDate.set(order.date, [...(byDate.get(order.date) ?? []), order])
  // Only days with ad data: without it, a day's profit would look better than it was.
  return new Map(
    adDays.map(({ date, spend }) => {
      const dayOrders = byDate.get(date) ?? []
      const { total } = buildProfit({
        orders: dayOrders,
        bundleSkus,
        listingRow: new Map(),
        campaignItems: new Map(),
        campaignDays: [],
        shopAdTotal: 0,
        shopAdDayCount: 1,
        periodDays: 1,
      })
      const ads = Number(spend)
      return [date, { date, orders: dayOrders.length, sales: total.sales, ads, profit: total.profit - ads }]
    })
  )
}

export async function getProfitTab(
  period: Period,
  today: string
): Promise<{ report: ProfitReport; recaps: Recap[]; autoTopUp: boolean | null; freshness: Freshness }> {
  const supabase = await createClient()
  const yesterday = addDays(today, -1)
  const [{ bundleSkus, costs }, campaigns, eventResult, topUpResult, freshness] = await Promise.all([
    loadProducts(supabase),
    loadCampaigns(supabase),
    supabase.from("grow_events").select("*").order("start_date", { ascending: false }),
    supabase
      .from("shopee_ad_balance")
      .select("auto_top_up")
      .not("auto_top_up", "is", null)
      .order("read_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    getFreshness(["ads"]),
  ])
  const events = (must(eventResult) as GrowEventRow[]).map(
    (row): GrowEvent => ({ name: row.name, start: row.start_date, end: row.end_date, kind: row.kind })
  )
  const shown = events.filter((event) => event.kind !== "other" && event.start < today).slice(0, RECAPS)
  const recapFrom = shown.length > 0 ? addDays(shown[shown.length - 1].start, -RECAP_LEAD_DAYS) : period.start
  const from = recapFrom < period.start ? recapFrom : period.start
  const to = period.end > yesterday ? period.end : yesterday

  const [listingRow, orders, shopDays, campaignDays] = await Promise.all([
    loadListingRows(supabase, bundleSkus),
    loadOrders(supabase, from, to, costs),
    loadShopAdDays(supabase, from, to),
    loadCampaignAdDays(supabase, period.start, period.end),
  ])
  const inPeriod = (date: string) => date >= period.start && date <= period.end
  const periodShopDays = shopDays.filter((day) => inPeriod(day.date))

  const report = buildProfit({
    orders: orders.filter((order) => inPeriod(order.date)),
    bundleSkus,
    listingRow,
    campaignItems: new Map(campaigns.map((row) => [Number(row.campaign_id), row.item_ids.map(Number)])),
    campaignDays: campaignDays.map((row) => ({ campaignId: Number(row.campaign_id), spend: Number(row.spend) })),
    shopAdTotal: periodShopDays.reduce((sum, day) => sum + Number(day.spend), 0),
    shopAdDayCount: periodShopDays.length,
    periodDays: daysInclusive(period.start, period.end),
  })
  const days = dailyTotals(orders, shopDays, bundleSkus)
  if (topUpResult.error) throw new Error(topUpResult.error.message)

  return {
    report,
    recaps: shown.flatMap((event) => buildRecap(event, events, days, today) ?? []),
    autoTopUp: (topUpResult.data as { auto_top_up: boolean } | null)?.auto_top_up ?? null,
    freshness: freshness.ads,
  }
}

export type AdsTabCampaign = {
  id: number
  name: string
  rowLabel: string
  status: string
  budget: number
  /** Null when today has not been read. */
  spendToday: number | null
  spend28: number
  /** Shopee's "broad" sales: any product bought within its window after an ad click. */
  sales28: number
  /** Over the same 28 days, against what the product keeps from each sale. */
  roas: RoasCheck
}

function toAdDay(row: ShopeeAdShopDailyRow): AdDay {
  return {
    date: row.date,
    spend: Number(row.spend),
    impressions: Number(row.impressions),
    clicks: Number(row.clicks),
    directOrders: Number(row.direct_orders),
    directGmv: Number(row.direct_gmv),
    broadOrders: Number(row.broad_orders),
    broadGmv: Number(row.broad_gmv),
  }
}

export async function getAdsTab(now: Date): Promise<{
  balance: number | null
  daysLeft: number | null
  averagePerDay: number | null
  campaigns: AdsTabCampaign[]
  trend: AdDay[]
  /** All ads over the 28 days; null without spend. */
  totalRoas: number | null
  /** `today` is the hourly read, `history` the daily one. */
  freshness: { today: Freshness; history: Freshness }
}> {
  const supabase = await createClient()
  const today = jakartaDate(now)
  const start = addDays(today, -AD_WINDOW_DAYS)
  const yesterday = addDays(today, -1)
  const { bundleSkus, costs } = await loadProducts(supabase)
  const [listingRow, orders, campaigns, campaignDays, shopDays, balanceResult, freshness] = await Promise.all([
    loadListingRows(supabase, bundleSkus),
    loadOrders(supabase, start, yesterday, costs),
    loadCampaigns(supabase),
    loadCampaignAdDays(supabase, start, today),
    loadShopAdDays(supabase, start, yesterday),
    supabase.from("shopee_ad_balance").select("balance").order("read_at", { ascending: false }).limit(1).maybeSingle(),
    getFreshness(["ads_hourly", "ads"], now),
  ])
  if (balanceResult.error) throw new Error(balanceResult.error.message)
  const balanceRow = balanceResult.data as { balance: number } | null
  const balance = balanceRow ? Number(balanceRow.balance) : null
  const runway = balanceRunway(
    balance ?? 0,
    shopDays.filter((day) => day.date >= addDays(today, -7)).map((day) => Number(day.spend))
  )

  const spend = new Map<number, { today: number | null; window: number; sales: number; clicks: number }>()
  for (const row of campaignDays) {
    const id = Number(row.campaign_id)
    const sums = spend.get(id) ?? { today: null, window: 0, sales: 0, clicks: 0 }
    if (row.date === today) sums.today = Number(row.spend)
    else {
      sums.window += Number(row.spend)
      sums.sales += Number(row.broad_gmv)
      sums.clicks += Number(row.clicks)
    }
    spend.set(id, sums)
  }

  // Only sales, fees and product cost are used here, so ads are left out.
  const { rows: products } = buildProfit({
    orders,
    bundleSkus,
    listingRow,
    campaignItems: new Map(),
    campaignDays: [],
    shopAdTotal: 0,
    shopAdDayCount: AD_WINDOW_DAYS,
    periodDays: AD_WINDOW_DAYS,
  })
  const trend = shopDays.map(toAdDay)
  const totalSpend = trend.reduce((sum, day) => sum + day.spend, 0)

  return {
    balance,
    daysLeft: balance === null ? null : runway.daysLeft,
    averagePerDay: runway.averagePerDay,
    campaigns: campaigns
      .map((row): AdsTabCampaign => {
        const id = Number(row.campaign_id)
        const sums = spend.get(id)
        const sold = new Set(row.item_ids.map((item) => listingRow.get(Number(item)) ?? null))
        const only = sold.size === 1 ? [...sold][0] : null
        return {
          id,
          name: row.name,
          rowLabel: only ? rowLabel(only) : "No single product",
          status: row.status,
          budget: Number(row.daily_budget),
          spendToday: sums?.today ?? null,
          spend28: sums?.window ?? 0,
          sales28: sums?.sales ?? 0,
          roas: checkRoas(
            { spend: sums?.window ?? 0, sales: sums?.sales ?? 0, clicks: sums?.clicks ?? 0 },
            products.find((product) => product.key === only) ?? null
          ),
        }
      })
      .filter((row) => row.status === "ongoing" || row.spend28 > 0 || (row.spendToday ?? 0) > 0)
      .sort((a, b) => Number(b.status === "ongoing") - Number(a.status === "ongoing") || b.spend28 - a.spend28),
    trend,
    totalRoas: totalSpend > 0 ? trend.reduce((sum, day) => sum + day.broadGmv, 0) / totalSpend : null,
    freshness: { today: freshness.ads_hourly, history: freshness.ads },
  }
}

/** Everything on the Offers tab, also for the forms that start there. */
export async function getOfferPlans(now: Date): Promise<{ offers: Offers; extras: Extras; vouchers: Vouchers }> {
  const supabase = await createClient()
  const offers = await loadOffers(supabase, now)
  const extras = await loadExtras(supabase, now, offers)
  return { offers, extras, vouchers: await loadVouchers(supabase, now, offers, extras) }
}

export async function getOffersTab(
  now: Date
): Promise<
  Offers & { extras: Extras; vouchers: Vouchers; flashSales: FlashSales; freshness: Freshness; extrasFreshness: Freshness; vouchersFreshness: Freshness }
> {
  const [{ offers, extras, vouchers }, freshness] = await Promise.all([
    getOfferPlans(now),
    getFreshness(["offers", "extras", "vouchers"], now),
  ])
  return {
    ...offers,
    extras,
    vouchers,
    flashSales: await loadFlashSales(await createClient(), now, offers.models),
    freshness: freshness.offers,
    extrasFreshness: freshness.extras,
    vouchersFreshness: freshness.vouchers,
  }
}

export type ListingKeyword = KeywordChange & { inTitle: boolean }
export type ListingView = {
  itemId: number
  name: string
  rowLabel: string
  rating: number
  reviewCount: number
  ad: ConversionCheck
  /** Null when the listing's orders cannot be told apart from another listing's. */
  view: ViewConversion | null
  keywords: ListingKeyword[]
}
export type ReviewView = {
  id: number
  product: string
  stars: number
  body: string | null
  topics: ReviewTopic[]
  /** Jakarta date. */
  day: string
}

const productLabel = (row: ProductRowKey | null | undefined) => (row ? rowLabel(row) : "No single product")

function keywordsFor(itemId: number, name: string, rows: ShopeeKeywordRow[]): ListingKeyword[] {
  const byWeek = new Map<string, ShopeeKeywordRow[]>()
  for (const row of rows) {
    if (Number(row.item_id) === itemId) byWeek.set(row.week, [...(byWeek.get(row.week) ?? []), row])
  }
  const [latest, before] = [...byWeek.keys()].sort().reverse()
  const week = (key: string | undefined) =>
    key === undefined
      ? null
      : (byWeek.get(key) ?? []).map((row) => ({
          keyword: row.keyword,
          searchVolume: Number(row.search_volume),
          suggestedBid: Number(row.suggested_bid),
          qualityScore: Number(row.quality_score),
        }))
  return compareKeywords(week(latest) ?? [], week(before)).map((keyword) => ({
    ...keyword,
    inTitle: keywordInTitle(keyword.keyword, name),
  }))
}

export async function getListingsTab(today: string): Promise<{
  listings: ListingView[]
  lowReviews: ReviewView[]
  textReviews: ReviewView[]
  reviewsPerWeek: { week: string; count: number }[]
  freshness: Record<"listings" | "reviews" | "keywords", Freshness>
  autoBoost: AutoBoost
}> {
  const supabase = await createClient()
  const yesterday = addDays(today, -1)
  const { bundleSkus, costs } = await loadProducts(supabase)
  const [listingRow, readings, orders, adDays, keywords, reviews, freshness] = await Promise.all([
    loadListingRows(supabase, bundleSkus),
    fetchAllRows<ShopeeListingDailyRow>(() =>
      supabase
        .from("shopee_listing_daily")
        .select("*")
        .gte("date", addDays(today, -READING_DAYS))
        .order("date", { ascending: false })
        .order("item_id")
    ).then(must),
    loadOrders(supabase, addDays(today, -VIEW_WINDOW_DAYS), yesterday, costs),
    loadListingAdDays(supabase, addDays(today, -CONVERSION_DAYS), yesterday),
    fetchAllRows<ShopeeKeywordRow>(() =>
      supabase
        .from("shopee_keywords")
        .select("*")
        .gte("week", addDays(today, -7 * KEYWORD_WEEKS))
        .order("week")
        .order("item_id")
        .order("keyword")
    ).then(must),
    fetchAllRows<ShopeeReviewRow>(() =>
      supabase
        .from("shopee_reviews")
        .select("*")
        .order("created_at", { ascending: false })
        .order("comment_id", { ascending: false })
    ).then(must),
    getFreshness(["listings", "reviews", "keywords"]),
  ])

  const live = readings.filter((row) => row.date === readings[0].date && row.status === "NORMAL")
  const liveWithRow = (row: ProductRowKey) => live.filter((listing) => listingRow.get(Number(listing.item_id)) === row).length
  const ordersWith = (row: ProductRowKey) =>
    orders.filter((order) => order.lines.some((line) => rowForSku(line.sku, bundleSkus) === row)).length

  const views = reviews.map(
    (row): ReviewView => ({
      id: Number(row.comment_id),
      product: productLabel(listingRow.get(Number(row.item_id))),
      stars: row.stars,
      body: row.body,
      topics: reviewTopics(row.body),
      day: jakartaDate(new Date(row.created_at)),
    })
  )
  const thisWeek = mondayOf(today)
  const perWeek = new Map(Array.from({ length: REVIEW_WEEKS }, (_, i) => [addDays(thisWeek, -7 * (REVIEW_WEEKS - 1 - i)), 0]))
  for (const { day } of views) {
    const week = mondayOf(day)
    if (perWeek.has(week)) perWeek.set(week, (perWeek.get(week) ?? 0) + 1)
  }

  return {
    listings: live
      .sort((a, b) => Number(b.views) - Number(a.views))
      .map((listing): ListingView => {
        const itemId = Number(listing.item_id)
        const row = listingRow.get(itemId)
        return {
          itemId,
          name: listing.item_name,
          rowLabel: productLabel(row),
          rating: Number(listing.rating),
          reviewCount: listing.review_count,
          ad: checkAdConversion(adDays.get(itemId) ?? [], yesterday),
          view:
            row && liveWithRow(row) === 1
              ? viewConversion(
                  Number(listing.views),
                  ordersWith(row),
                  readings.filter((reading) => Number(reading.item_id) === itemId).length
                )
              : null,
          keywords: keywordsFor(itemId, listing.item_name, keywords),
        }
      }),
    lowReviews: views.filter((review) => review.stars <= 3),
    textReviews: views.filter((review) => review.body !== null),
    reviewsPerWeek: [...perWeek].map(([week, count]) => ({ week, count })),
    freshness: { listings: freshness.listings, reviews: freshness.reviews, keywords: freshness.keywords },
    autoBoost: await loadAutoBoost(supabase),
  }
}

export async function getCustomersTab(): Promise<{
  since: string | null
  buyers: number
  repeatBuyers: number
  repeatRate: number | null
  medianDays: number | null
  secondOrder: { label: string; orders: number }[]
  freshness: Freshness
}> {
  const supabase = await createClient()
  const [{ bundleSkus }, totals, freshness] = await Promise.all([
    loadProducts(supabase),
    supabase.rpc("get_shopee_repeat_buyers"),
    getFreshness(["buyers"]),
  ])
  const data = must(totals) as {
    since: string | null
    buyers: number
    repeat_buyers: number
    median_days_between: number | null
    second_order: { sku: string; orders: number }[]
  }
  const byRow = new Map<ProductRowKey, number>()
  for (const { sku, orders } of data.second_order) {
    const row = rowForSku(sku, bundleSkus)
    byRow.set(row, (byRow.get(row) ?? 0) + orders)
  }
  return {
    since: data.since,
    buyers: data.buyers,
    repeatBuyers: data.repeat_buyers,
    repeatRate: data.buyers > 0 ? data.repeat_buyers / data.buyers : null,
    medianDays: data.median_days_between,
    secondOrder: PRODUCT_ROWS.flatMap(({ key, label }) => {
      const orders = byRow.get(key)
      return orders ? [{ label, orders }] : []
    }).sort((a, b) => b.orders - a.orders),
    freshness: freshness.buyers,
  }
}
