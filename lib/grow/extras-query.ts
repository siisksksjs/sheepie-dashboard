import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { isQualifyingSalesStatus } from "@/supabase/functions/_shared/sales-metrics"
import { loadSavedBundles, type SavedBundle } from "./bundles-query"
import {
  isOpen, offerStatus, suggestGift, suggestOffer, summarizeExtras,
  type Draft, type ExtraOption, type ExtrasCatalog, type ExtrasResult, type OfferState, type OfferStatus, type OpenOffer,
} from "./extras"
import { must } from "./load"
import { modelLabel, type OfferModel } from "./offers"
import { loadOffers, type Offers } from "./offers-query"
import { rowForListing, rowLabel } from "./products"
import type { GrowSettings } from "./settings"

export type SentExtra = { itemId: number; modelId: number; label: string; price: number; normalPrice: number; cost: number }
export type ExtrasOffer = {
  id: string
  name: string
  mainItems: { itemId: number; label: string }[]
  extras: SentExtra[]
  perOrder: number
  /** Set for a gift deal, null for checkout extras. */
  minSpend: number | null
  startAt: string
  endAt: string
  stoppedAt: string | null
  status: OfferStatus
  message: string | null
  result: ExtrasResult
  log: { id: number; at: string; who: string; what: string }[]
}
export type Extras = {
  settings: GrowSettings
  catalog: ExtrasCatalog
  /** Newest first. */
  offers: ExtrasOffer[]
  /** Newest first. */
  bundles: SavedBundle[]
  /** The offers and bundles that keep their products busy. */
  open: OpenOffer[]
  suggestion: Pick<Draft, "mainItemIds" | "extras"> | null
  giftSuggestion: Pick<Draft, "mainItemIds" | "extras" | "minSpend"> | null
}

type OfferRow = {
  id: string
  name: string
  main_items: { itemId: number; label: string }[]
  extras: SentExtra[]
  per_order: number
  min_spend: number | null
  start_at: string
  end_at: string
  state: OfferState
  message: string | null
  created_at: string
  stopped_at: string | null
}
type LogRow = { id: number; offer_id: string | null; at: string; who: string; what: string }
type SaleRow = {
  order_id: string
  offer_id: string
  item_id: number
  model_id: number
  is_extra: boolean
  quantity: number
  price: number
  orders: { status: string; channel_fees: number | null; order_line_items: { quantity: number; selling_price: number }[] | null }
}

/** More product names than this do not fit in a label. */
const MAX_NAMES = 2

export function toOption(model: OfferModel, listing: string, stockBySku: ReadonlyMap<string, number>): ExtraOption {
  return {
    itemId: model.itemId,
    modelId: model.modelId,
    label: modelLabel(model),
    listing,
    isKit: model.isKit,
    packs: model.packs,
    price: model.price,
    cost: model.cost,
    lowest: model.safe.asExtra,
    withAds: model.safe.withAds,
    counted: model.isKit ? null : (stockBySku.get(model.sku) ?? null),
  }
}

async function loadCatalog(supabase: SupabaseClient, { models, stockBySku, settings, unlinkedItemIds }: Offers): Promise<ExtrasCatalog> {
  const titleRows = must(
    await fetchAllRows<{ item_id: number; item_name: string | null }>(() =>
      supabase.from("shopee_listing_map").select("item_id, item_name").order("item_id").order("model_id")
    )
  )
  const titles = new Map(titleRows.map((row) => [Number(row.item_id), row.item_name]))
  const titleOf = (itemId: number) => titles.get(itemId) || `Listing ${itemId}`
  const byListing = new Map<number, Offers["models"]>()
  for (const model of models) byListing.set(model.itemId, [...(byListing.get(model.itemId) ?? []), model])

  const labels = new Map<number, string>()
  const used = new Set<string>()
  for (const [itemId, options] of byListing) {
    const title = titleOf(itemId)
    const row = rowForListing(options.map((option) => option.sku), new Set(options.filter((option) => option.isKit).map((option) => option.sku)))
    const isPlain = row !== null && row !== "kits" && row !== "other"
    const names = [...new Set(options.map((option) => option.name))]
    // A listing with a mix of products is only told apart by its title in Shopee.
    const label = isPlain ? rowLabel(row) : names.length <= MAX_NAMES ? names.join(", ") : title
    labels.set(itemId, used.has(label) ? `${label} (${title})` : label)
    used.add(label)
  }
  return {
    feeRate: settings.feeRate,
    packagingCost: settings.packagingCost,
    listings: [
      ...[...byListing].map(([itemId, options]) => {
        const singles = options.filter((option) => option.packs === 1 && !option.isKit).map((option) => option.price)
        return { itemId, label: labels.get(itemId)!, price: singles.length > 0 ? Math.min(...singles) : null, hasUnlinked: unlinkedItemIds.has(itemId) }
      }),
      ...[...unlinkedItemIds]
        .filter((itemId) => !byListing.has(itemId))
        .map((itemId) => ({ itemId, label: titleOf(itemId), price: null, hasUnlinked: true })),
    ],
    options: models.map((model) => toOption(model, labels.get(model.itemId)!, stockBySku)),
  }
}

/** Shopee's share of a whole order; null until Shopee has reported its fees. */
function feeShare({ channel_fees, order_line_items }: SaleRow["orders"]): number | null {
  const sales = (order_line_items ?? []).reduce((sum, line) => sum + Number(line.selling_price) * Number(line.quantity), 0)
  return Number(channel_fees) > 0 && sales > 0 ? Number(channel_fees) / sales : null
}

async function loadSavedOffers(supabase: SupabaseClient, feeRate: number, now: Date): Promise<ExtrasOffer[]> {
  const [rows, logRows, saleRows] = await Promise.all([
    supabase
      .from("shopee_extras_offers")
      .select("id, name, main_items, extras, per_order, min_spend, start_at, end_at, state, message, created_at, stopped_at")
      .order("created_at", { ascending: false })
      .then((result) => must(result) as OfferRow[]),
    fetchAllRows<LogRow>(() => supabase.from("shopee_extras_log").select("id, offer_id, at, who, what").order("id")).then(must),
    fetchAllRows(() =>
      supabase
        .from("shopee_extras_sales")
        .select("order_id, offer_id, item_id, model_id, is_extra, quantity, price, orders(status, channel_fees, order_line_items(quantity, selling_price))")
        .order("order_id")
        .order("offer_id")
        .order("item_id")
        .order("model_id")
        .order("is_extra")
    ).then((result) => must(result) as unknown as SaleRow[]),
  ])
  const orders = new Map(
    saleRows.map((row) => [row.order_id, { counts: isQualifyingSalesStatus(row.orders.status), feeShare: feeShare(row.orders) }])
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    mainItems: row.main_items,
    extras: row.extras,
    perOrder: row.per_order,
    minSpend: row.min_spend === null ? null : Number(row.min_spend),
    startAt: row.start_at,
    endAt: row.end_at,
    stoppedAt: row.stopped_at,
    status: offerStatus({ state: row.state, startAt: row.start_at, endAt: row.end_at, createdAt: row.created_at }, now),
    message: row.message,
    result: summarizeExtras(
      row.extras,
      saleRows
        .filter((sale) => sale.offer_id === row.id)
        .map((sale) => ({
          orderId: sale.order_id,
          itemId: Number(sale.item_id),
          modelId: Number(sale.model_id),
          isExtra: sale.is_extra,
          quantity: Number(sale.quantity),
          price: Number(sale.price),
        })),
      orders,
      feeRate,
      row.min_spend === null ? 0 : Number(row.min_spend)
    ),
    log: logRows.filter((entry) => entry.offer_id === row.id).map(({ id, at, who, what }) => ({ id: Number(id), at, who, what })),
  }))
}

/** Everything about checkout extras, gift deals and bundles. Pass `loaded` when the offers are already read. */
export async function loadExtras(supabase: SupabaseClient, now: Date, loaded?: Offers): Promise<Extras> {
  const all = loaded ?? (await loadOffers(supabase, now))
  const [catalog, offers, bundles] = await Promise.all([
    loadCatalog(supabase, all),
    loadSavedOffers(supabase, all.settings.feeRate, now),
    loadSavedBundles(supabase, now),
  ])
  const open = [
    ...offers.map((offer) => ({ ...offer, items: [...offer.mainItems, ...offer.extras] })),
    ...bundles,
  ]
    .filter((offer) => isOpen(offer.status))
    .map(({ name, items, startAt, endAt }) => ({ name, itemIds: [...new Set(items.map((item) => item.itemId))], startAt, endAt }))
  const busy = new Set(open.flatMap((offer) => offer.itemIds))
  const free = {
    ...catalog,
    listings: catalog.listings.filter((listing) => !busy.has(listing.itemId)),
    options: catalog.options.filter((option) => !busy.has(option.itemId)),
  }
  return { settings: all.settings, catalog, offers, bundles, open, suggestion: suggestOffer(free), giftSuggestion: suggestGift(catalog, busy) }
}
