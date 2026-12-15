import { createClient } from "@/lib/supabase/server"
import type { AdDay } from "@/lib/shopee/insights/client"
import type { GrowEventRow, ShopeeAdShopDailyRow } from "@/lib/types/database.types"
import { addDays, daysInclusive, jakartaDate, type Period } from "./dates"
import { buildRecap, type DayTotals, type GrowEvent, type Recap } from "./events"
import {
  loadCampaignAdDays,
  loadCampaigns,
  loadListingRows,
  loadOrders,
  loadProducts,
  loadShopAdDays,
  must,
  type DatedOrder,
} from "./load"
import { balanceRunway } from "./pace"
import { rowLabel } from "./products"
import { buildProfit, type ProfitReport } from "./profit"

const RECAPS = 6
/** Enough ordinary days before the oldest shown event: 28, plus the sale days skipped among them. */
const RECAP_LEAD_DAYS = 60
const AD_WINDOW_DAYS = 28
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
