import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { addDays, jakartaDate } from "./dates"
import { wasSeen, type OfferStatus } from "./extras"
import { loadOrders, must, type DatedOrder } from "./load"
import { countReach, type Reach, type RecentOrder } from "./vouchers"

const DAY = 86_400_000
const MINUTE = 60_000
/** How far back the forms look for orders that already buy enough. */
const RECENT_DAYS = 90
/** Fewer days say little about what buyers do. */
const MIN_REACH_DAYS = 3

/** Orders that bought enough while an offer ran, and in as many days before. */
export type ReachCompared = { days: number; during: Reach; before: Reach }
export type Seen = { status: OfferStatus; startAt: string; endAt: string; stoppedAt: string | null }
type Period = { from: string; to: string }
/** What counts as enough. `items` null is the whole shop. */
type Goal = { items: { itemId: number }[] | null; goal: number; unit: "amount" | "quantity" }

const toRecent = (order: DatedOrder): RecentOrder => order.lines.map(({ sku, sellingPrice, quantity }) => ({ sku, amount: sellingPrice * quantity, quantity }))

/** The whole days an offer ran, and as many just before it started. Null when it ran too short. */
function periodsOf(offer: Seen, yesterday: string): { days: number; during: Period; before: Period } | null {
  if (!wasSeen(offer)) return null
  const started = jakartaDate(new Date(offer.startAt))
  const from = jakartaDate(new Date(Date.parse(offer.startAt) - 1)) < started ? started : addDays(started, 1)
  // An end at 23:59 still makes a whole day.
  const lastDay = addDays(jakartaDate(new Date(Date.parse(offer.stoppedAt ?? offer.endAt) + MINUTE)), -1)
  const to = lastDay < yesterday ? lastDay : yesterday
  const days = (Date.parse(to) - Date.parse(from)) / DAY + 1
  if (days < MIN_REACH_DAYS) return null
  return { days, during: { from, to }, before: { from: addDays(started, -days), to: addDays(started, -1) } }
}

/** The orders of the last 90 days, and further back when one of these offers needs it. */
export async function loadReach(supabase: SupabaseClient, now: Date, seen: Seen[]) {
  const yesterday = addDays(jakartaDate(now), -1)
  const recentFrom = addDays(yesterday, 1 - RECENT_DAYS)
  const ordersFrom = seen.reduce((from, offer) => {
    const start = periodsOf(offer, yesterday)?.before.from
    return start && start < from ? start : from
  }, recentFrom)
  const [orders, mapRows] = await Promise.all([
    loadOrders(supabase, ordersFrom, yesterday, new Map()),
    fetchAllRows<{ item_id: number; sku: string | null }>(() =>
      supabase.from("shopee_listing_map").select("item_id, sku").order("item_id").order("model_id")
    ).then(must),
  ])
  const skus: Record<number, string[]> = {}
  for (const { item_id, sku } of mapRows) if (sku) skus[item_id] = [...new Set([...(skus[item_id] ?? []), sku])]
  const between = ({ from, to }: Period) => orders.filter((order) => order.date >= from && order.date <= to).map(toRecent)

  return {
    recent: between({ from: recentFrom, to: yesterday }),
    skus,
    /** `offer` must be one of those given above. */
    compare(offer: Seen, { items, goal, unit }: Goal): ReachCompared | null {
      const periods = periodsOf(offer, yesterday)
      if (!periods) return null
      const covered = items && new Set(items.flatMap((item) => skus[item.itemId] ?? []))
      const count = (when: Period) => countReach(between(when), covered, goal, unit)
      return { days: periods.days, during: count(periods.during), before: count(periods.before) }
    },
  }
}
