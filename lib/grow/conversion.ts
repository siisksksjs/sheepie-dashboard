import { addDays } from "./dates"

const RECENT_DAYS = 7
const BEFORE_DAYS = 28
const MIN_RECENT_CLICKS = 100
/** Dropped means at most this share of the earlier rate is left. */
const DROPPED_TO = 0.7
/** Shopee seems to count views over a rolling 30 days; this many readings confirm it. */
const VIEW_READINGS_NEEDED = 30

export type ConversionCheck = {
  recent: number | null
  before: number | null
  recentClicks: number
  dropped: boolean
}

type AdClicks = { date: string; clicks: number; directOrders: number }

/** Ad days per listing. A campaign for several listings says nothing about one of them. */
export function adDaysByListing(
  campaigns: { campaignId: number; itemIds: number[] }[],
  days: (AdClicks & { campaignId: number })[]
): Map<number, AdClicks[]> {
  const listing = new Map(campaigns.filter((c) => c.itemIds.length === 1).map((c) => [c.campaignId, c.itemIds[0]]))
  const result = new Map<number, AdClicks[]>()
  for (const { campaignId, date, clicks, directOrders } of days) {
    const itemId = listing.get(campaignId)
    if (itemId === undefined) continue
    result.set(itemId, [...(result.get(itemId) ?? []), { date, clicks, directOrders }])
  }
  return result
}

/** Ad clicks that became an order: the 7 days ending on `lastDay` against the 28 days before them. */
export function checkAdConversion(
  days: AdClicks[],
  lastDay: string
): ConversionCheck {
  const recentStart = addDays(lastDay, 1 - RECENT_DAYS)
  const beforeStart = addDays(recentStart, -BEFORE_DAYS)
  const recent = { clicks: 0, orders: 0 }
  const before = { clicks: 0, orders: 0 }
  for (const day of days) {
    if (day.date < beforeStart || day.date > lastDay) continue
    const bucket = day.date >= recentStart ? recent : before
    bucket.clicks += day.clicks
    bucket.orders += day.directOrders
  }
  const rate = ({ clicks, orders }: typeof recent) => (clicks > 0 ? orders / clicks : null)
  const recentRate = rate(recent)
  const beforeRate = rate(before)
  return {
    recent: recentRate,
    before: beforeRate,
    recentClicks: recent.clicks,
    dropped:
      recentRate !== null &&
      beforeRate !== null &&
      beforeRate > 0 &&
      recent.clicks >= MIN_RECENT_CLICKS &&
      recentRate <= beforeRate * DROPPED_TO,
  }
}

export type ViewConversion = { status: "collecting"; readings: number } | { status: "ready"; rate: number | null }

export function viewConversion(views: number, orders: number, readings: number): ViewConversion {
  if (readings < VIEW_READINGS_NEEDED) return { status: "collecting", readings }
  return { status: "ready", rate: views > 0 ? orders / views : null }
}
