import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { suggestBundle } from "./bundles"
import type { BundleWithReach } from "./bundles-query"
import { isOpen, offerStatus, type ExtraOption, type OfferState, type OfferStatus } from "./extras"
import { toOption, type Extras } from "./extras-query"
import { must } from "./load"
import type { Offers } from "./offers-query"
import { loadReach, type ReachCompared } from "./reach-query"
import {
  suggestVoucher, type OpenBundle, type OpenExtra, type OpenGift, type OpenVoucher, type RecentOrder, type Shown, type VoucherDraft,
} from "./vouchers"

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
  reach: ReachCompared | null
}
export type Vouchers = {
  /** Newest first. */
  vouchers: SavedVoucher[]
  open: OpenVoucher[]
  /** Newest first. Bundles are here because they are counted from the same orders. */
  bundles: BundleWithReach[]
  openBundles: OpenBundle[]
  /** Gift deals that can meet a voucher in one order. */
  gifts: OpenGift[]
  /** Checkout extras that can be in the same order. */
  extras: OpenExtra[]
  /** Options without stock now. */
  soldOut: ExtraOption[]
  suggestion: ReturnType<typeof suggestVoucher>
  bundleSuggestion: ReturnType<typeof suggestBundle>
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

/** Everything about vouchers and bundles, for the lists and the forms. */
export async function loadVouchers(supabase: SupabaseClient, now: Date, { soldOut, stockBySku }: Offers, extras: Extras): Promise<Vouchers> {
  const { catalog, offers } = extras
  const saved = await loadSaved(supabase, now)
  const { recent, skus, compare } = await loadReach(supabase, now, [...saved, ...extras.bundles])

  const open = saved
    .filter((voucher) => isOpen(voucher.status))
    .map(({ name, items, percent, amount, minSpend, startAt, endAt }) => ({
      name, percent, amount, minSpend, startAt, endAt, wholeShop: items === null, itemIds: (items ?? []).map((item) => item.itemId),
    }))
  const openOffers = offers.filter((offer) => isOpen(offer.status))
  const suggestion = suggestVoucher(catalog)
  const isBusy = open.some((voucher) => voucher.wholeShop || voucher.itemIds.some((itemId) => suggestion?.itemIds.includes(itemId)))

  return {
    vouchers: saved.map((voucher) => ({
      ...voucher,
      // One that only some buyers could see says nothing about all orders.
      reach: voucher.shown === "everyone" ? compare(voucher, { items: voucher.items, goal: voucher.minSpend, unit: "amount" }) : null,
    })),
    open,
    bundles: extras.bundles.map((bundle) => ({
      ...bundle,
      reach: compare(bundle, { items: bundle.items, goal: bundle.tiers[0].pieces, unit: "quantity" }),
    })),
    openBundles: extras.bundles
      .filter((bundle) => isOpen(bundle.status))
      .map(({ name, items, tiers, startAt, endAt }) => ({ name, itemIds: items.map((item) => item.itemId), tiers, startAt, endAt })),
    soldOut: soldOut.map((model) => toOption(model, "", stockBySku)),
    extras: openOffers
      .filter((offer) => offer.minSpend === null)
      .map((offer) => ({
        name: offer.name,
        mainItemIds: offer.mainItems.map((item) => item.itemId),
        extras: offer.extras.map(({ itemId, label, price, cost }) => ({ itemId, label, price, cost })),
        startAt: offer.startAt,
        endAt: offer.endAt,
      })),
    gifts: openOffers
      .filter((offer) => offer.minSpend !== null)
      .map((offer) => ({
        name: offer.name,
        itemIds: offer.mainItems.map((item) => item.itemId),
        minSpend: offer.minSpend!,
        giftCost: Math.max(...offer.extras.map((gift) => gift.cost)),
        startAt: offer.startAt,
        endAt: offer.endAt,
      })),
    suggestion: isBusy ? null : suggestion,
    bundleSuggestion: suggestBundle(catalog, new Set(extras.open.flatMap((offer) => offer.itemIds))),
    recent,
    skus,
  }
}
