import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { addDays, jakartaDate } from "./dates"
import { isOpen, offerStatus, wasSeen, type OfferState, type OfferStatus } from "./extras"
import type { Extras } from "./extras-query"
import { loadOrders, must, type DatedOrder } from "./load"
import type { Offers } from "./offers-query"
import { countReach, suggestVoucher, type OpenGift, type OpenVoucher, type Reach, type RecentOrder, type Shown, type VoucherDraft } from "./vouchers"

const DAY = 86_400_000
/** How far back the form looks for orders that already spend enough. */
export const RECENT_DAYS = 90
/** Fewer days say little about what buyers do. */
const MIN_REACH_DAYS = 3

export type SavedVoucher = Pick<VoucherDraft, "id" | "name" | "code" | "shown" | "percent" | "amount" | "minSpend" | "quantity"> & {
  /** Null for the whole shop. */
  items: { itemId: number; label: string }[] | null
  used: number
  startAt: string
  endAt: string
  stoppedAt: string | null
  status: OfferStatus
  message: string | null
  log: { id: number; at: string; who: string; what: string }[]
  /** Orders that reached the lowest spend while it ran, and in as many days before. Null when that says nothing. */
  reach: { days: number; during: Reach; before: Reach } | null
}
export type Vouchers = {
  /** Newest first. */
  vouchers: SavedVoucher[]
  open: OpenVoucher[]
  /** Gift deals that can meet a voucher in one order. */
  gifts: OpenGift[]
  suggestion: ReturnType<typeof suggestVoucher>
  /** The orders of the last 90 days. */
  recent: RecentOrder[]
  /** The products of each listing, as orders name them. */
  skus: Record<number, string[]>
}

type Row = {
  id: string
  name: string
  code: string
  items: SavedVoucher["items"]
  shown: Shown
  percent: number | null
  amount: number | string
  min_spend: number | string
  quantity: number
  used: number
  start_at: string
  end_at: string
  state: OfferState
  message: string | null
  created_at: string
  stopped_at: string | null
}
type LogRow = { id: number; voucher_id: string | null; at: string; who: string; what: string }
type Period = { from: string; to: string }

const toRecent = (order: DatedOrder): RecentOrder => order.lines.map(({ sku, sellingPrice, quantity }) => ({ sku, amount: sellingPrice * quantity }))

/** The complete days a voucher ran, and as many just before. Null when it ran too short or only for some buyers. */
function reachPeriods(voucher: SavedVoucher, yesterday: string): { days: number; during: Period; before: Period } | null {
  if (voucher.shown !== "everyone" || !wasSeen(voucher)) return null
  const from = jakartaDate(new Date(voucher.startAt))
  const end = jakartaDate(new Date(voucher.stoppedAt ?? voucher.endAt))
  const to = end < yesterday ? end : yesterday
  const days = (Date.parse(to) - Date.parse(from)) / DAY + 1
  if (days < MIN_REACH_DAYS) return null
  return { days, during: { from, to }, before: { from: addDays(from, -days), to: addDays(from, -1) } }
}

async function loadSaved(supabase: SupabaseClient, now: Date): Promise<SavedVoucher[]> {
  const [rows, logRows] = await Promise.all([
    supabase
      .from("shopee_vouchers")
      .select("id, name, code, items, shown, percent, amount, min_spend, quantity, used, start_at, end_at, state, message, created_at, stopped_at")
      .order("created_at", { ascending: false })
      .then((result) => must(result) as Row[]),
    fetchAllRows<LogRow>(() =>
      supabase.from("shopee_extras_log").select("id, voucher_id, at, who, what").not("voucher_id", "is", null).order("id")
    ).then(must),
  ])
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    items: row.items,
    shown: row.shown,
    percent: row.percent,
    amount: Number(row.amount),
    minSpend: Number(row.min_spend),
    quantity: row.quantity,
    used: row.used,
    startAt: row.start_at,
    endAt: row.end_at,
    stoppedAt: row.stopped_at,
    status: offerStatus({ state: row.state, startAt: row.start_at, endAt: row.end_at, createdAt: row.created_at }, now),
    message: row.message,
    log: logRows.filter((entry) => entry.voucher_id === row.id).map(({ id, at, who, what }) => ({ id: Number(id), at, who, what })),
    reach: null,
  }))
}

/** Everything about vouchers, for the list and the form. */
export async function loadVouchers(supabase: SupabaseClient, now: Date, { models }: Offers, { catalog, offers }: Extras): Promise<Vouchers> {
  const saved = await loadSaved(supabase, now)
  const yesterday = addDays(jakartaDate(now), -1)
  const recentFrom = addDays(yesterday, 1 - RECENT_DAYS)
  const periods = saved.map((voucher) => reachPeriods(voucher, yesterday))
  const ordersFrom = periods.reduce((from, period) => (period && period.before.from < from ? period.before.from : from), recentFrom)
  const orders = await loadOrders(supabase, ordersFrom, yesterday, new Map())

  const skus: Record<number, string[]> = {}
  for (const { itemId, sku } of models) skus[itemId] = [...new Set([...(skus[itemId] ?? []), sku])]
  const between = ({ from, to }: Period) => orders.filter((order) => order.date >= from && order.date <= to).map(toRecent)

  const open = saved
    .filter((voucher) => isOpen(voucher.status))
    .map(({ name, items, percent, amount, minSpend, startAt, endAt }) => ({
      name, percent, amount, minSpend, startAt, endAt, wholeShop: items === null, itemIds: (items ?? []).map((item) => item.itemId),
    }))
  const suggestion = suggestVoucher(catalog)
  const isBusy = open.some((voucher) => voucher.wholeShop || voucher.itemIds.some((itemId) => suggestion?.itemIds.includes(itemId)))

  return {
    vouchers: saved.map((voucher, index) => {
      const period = periods[index]
      if (!period) return voucher
      const covered = voucher.items && new Set(voucher.items.flatMap((item) => skus[item.itemId] ?? []))
      const count = (when: Period) => countReach(between(when), covered, voucher.minSpend)
      return { ...voucher, reach: { days: period.days, during: count(period.during), before: count(period.before) } }
    }),
    open,
    gifts: offers
      .filter((offer) => offer.minSpend !== null && isOpen(offer.status))
      .map((offer) => ({
        name: offer.name,
        itemIds: offer.mainItems.map((item) => item.itemId),
        minSpend: offer.minSpend!,
        giftCost: Math.max(...offer.extras.map((gift) => gift.cost)),
        startAt: offer.startAt,
        endAt: offer.endAt,
      })),
    suggestion: isBusy ? null : suggestion,
    recent: between({ from: recentFrom, to: yesterday }),
    skus,
  }
}
