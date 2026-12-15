import { createClient } from "@/lib/supabase/server"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { AdDay } from "@/lib/shopee/insights/client"
import type { GrowEventRow, ShopeeAdCampaignRow, ShopeeAdDailyRow, ShopeeAdShopDailyRow } from "@/lib/types/database.types"
import { QUALIFYING_SALES_STATUSES, resolveSalesUnitCost } from "@/supabase/functions/_shared/sales-metrics"
import { addDays, daysInclusive, jakartaDate, type Period } from "./dates"
import { buildRecap, type DayTotals, type GrowEvent, type Recap } from "./events"
import { balanceRunway } from "./pace"
import { rowForListing, rowLabel, type ProductRowKey } from "./products"
import { buildProfit, type ProfitOrder, type ProfitReport } from "./profit"

const RECAPS = 6
/** Enough ordinary days before the oldest shown event: 28, plus the sale days skipped among them. */
const RECAP_LEAD_DAYS = 60
const AD_WINDOW_DAYS = 28
/** The route stops at 5 minutes, so a longer "running" was cut off. */
const CUT_OFF_MS = 10 * 60_000

type Supabase = Awaited<ReturnType<typeof createClient>>

export type Freshness = { lastOk: string | null; lastFailed: { at: string; message: string } | null }

type DatedOrder = ProfitOrder & { date: string }

type OrderRow = {
  id: string
  order_date: string
  channel_fees: number | null
  external_status: string | null
  source: string
  order_line_items:
    | { sku: string; quantity: number; pack_size: string | null; selling_price: number; cost_per_unit_snapshot: number | null }[]
    | null
}

/** Grow shows money, so a failed query must never look like "no sales". */
function must<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message)
  return result.data as NonNullable<T>
}

async function loadProducts(supabase: Supabase) {
  const products = must(await supabase.from("products").select("sku, is_bundle, cost_per_unit")) as {
    sku: string
    is_bundle: boolean
    cost_per_unit: number | null
  }[]
  return {
    bundleSkus: new Set(products.filter((product) => product.is_bundle).map((product) => product.sku)),
    costs: new Map(products.map((product) => [product.sku, product.cost_per_unit])),
  }
}

/** Which product each listing's ads belong to. */
async function loadListingRows(supabase: Supabase, bundleSkus: ReadonlySet<string>): Promise<Map<number, ProductRowKey | null>> {
  const rows = must(
    await fetchAllRows<{ item_id: number; sku: string | null }>(() =>
      supabase.from("shopee_listing_map").select("item_id, sku").order("item_id").order("model_id")
    )
  )
  const skus = new Map<number, string[]>()
  for (const { item_id, sku } of rows) {
    if (sku) skus.set(Number(item_id), [...(skus.get(Number(item_id)) ?? []), sku])
  }
  return new Map([...skus].map(([itemId, list]) => [itemId, rowForListing(list, bundleSkus)]))
}

async function loadOrders(
  supabase: Supabase,
  from: string,
  to: string,
  costs: ReadonlyMap<string, number | null>
): Promise<DatedOrder[]> {
  const rows = must(
    await fetchAllRows<OrderRow>(() =>
      supabase
        .from("orders")
        .select(
          "id, order_date, channel_fees, external_status, source, order_line_items(sku, quantity, pack_size, selling_price, cost_per_unit_snapshot)"
        )
        .eq("channel", "shopee")
        .in("status", QUALIFYING_SALES_STATUSES)
        .gte("order_date", from)
        .lte("order_date", to)
        .order("id")
    )
  )
  return rows.map((row) => ({
    date: row.order_date.slice(0, 10),
    channelFees: row.channel_fees,
    externalStatus: row.external_status,
    source: row.source,
    lines: (row.order_line_items ?? []).map((line) => ({
      sku: line.sku,
      quantity: line.quantity,
      packSize: line.pack_size,
      sellingPrice: Number(line.selling_price),
      unitCost: resolveSalesUnitCost(line.cost_per_unit_snapshot, costs.get(line.sku)),
    })),
  }))
}

async function loadShopAdDays(supabase: Supabase, from: string, to: string): Promise<ShopeeAdShopDailyRow[]> {
  return must(
    await fetchAllRows<ShopeeAdShopDailyRow>(() =>
      supabase.from("shopee_ad_shop_daily").select("*").gte("date", from).lte("date", to).order("date")
    )
  )
}

async function loadCampaignAdDays(supabase: Supabase, from: string, to: string): Promise<ShopeeAdDailyRow[]> {
  return must(
    await fetchAllRows<ShopeeAdDailyRow>(() =>
      supabase
        .from("shopee_ad_daily")
        .select("*")
        .gte("date", from)
        .lte("date", to)
        .order("date")
        .order("campaign_id")
    )
  )
}

async function loadCampaigns(supabase: Supabase): Promise<ShopeeAdCampaignRow[]> {
  return must(
    await fetchAllRows<ShopeeAdCampaignRow>(() => supabase.from("shopee_ad_campaigns").select("*").order("campaign_id"))
  )
}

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
  spendToday: number
  spend28: number
  /** Shopee's "broad" sales: any product bought within its window after an ad click. */
  sales28: number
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
  averagePerDay: number
  campaigns: AdsTabCampaign[]
  trend: AdDay[]
  /** `today` is the hourly read, `history` the daily one. */
  freshness: { today: Freshness; history: Freshness }
}> {
  const supabase = await createClient()
  const today = jakartaDate(now)
  const start = addDays(today, -AD_WINDOW_DAYS)
  const yesterday = addDays(today, -1)
  const { bundleSkus } = await loadProducts(supabase)
  const [listingRow, campaigns, campaignDays, shopDays, balanceResult, freshness] = await Promise.all([
    loadListingRows(supabase, bundleSkus),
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

  const spend = new Map<number, { today: number; window: number; sales: number }>()
  for (const row of campaignDays) {
    const id = Number(row.campaign_id)
    const sums = spend.get(id) ?? { today: 0, window: 0, sales: 0 }
    if (row.date === today) sums.today += Number(row.spend)
    else {
      sums.window += Number(row.spend)
      sums.sales += Number(row.broad_gmv)
    }
    spend.set(id, sums)
  }

  return {
    balance,
    daysLeft: balance === null ? null : runway.daysLeft,
    averagePerDay: runway.averagePerDay,
    campaigns: campaigns
      .map((row): AdsTabCampaign => {
        const id = Number(row.campaign_id)
        const sums = spend.get(id)
        const products = new Set(row.item_ids.map((item) => listingRow.get(Number(item)) ?? null))
        const only = products.size === 1 ? [...products][0] : null
        return {
          id,
          name: row.name,
          rowLabel: only ? rowLabel(only) : "Several products",
          status: row.status,
          budget: Number(row.daily_budget),
          spendToday: sums?.today ?? 0,
          spend28: sums?.window ?? 0,
          sales28: sums?.sales ?? 0,
        }
      })
      .filter((row) => row.status === "ongoing" || row.spend28 > 0 || row.spendToday > 0)
      .sort((a, b) => Number(b.status === "ongoing") - Number(a.status === "ongoing") || b.spend28 - a.spend28),
    trend: shopDays.map(toAdDay),
    freshness: { today: freshness.ads_hourly, history: freshness.ads },
  }
}
