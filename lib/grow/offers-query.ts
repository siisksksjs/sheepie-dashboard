import type { SupabaseClient } from "@supabase/supabase-js"

import { DEFAULT_PACK_SIZE, getPackMultiplier, isValidPackSize } from "@/lib/products/pack-sizes"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { ShopeeDiscountRow, ShopeeModelPriceRow } from "@/lib/types/database.types"
import { addDays, jakartaDate } from "./dates"
import type { FlashItem } from "./flash-sales"
import { loadCampaignAdDays, loadCampaigns, loadProducts, must } from "./load"
import { adCostPerOrder, checkOffers, modelLabel, priceRisk, safePrices, type OfferModel, type OfferWarning, type SafePrices } from "./offers"
import { PRODUCT_ROWS, rowForSku } from "./products"
import { loadSettings, type GrowSettings } from "./settings"

const AD_WINDOW_DAYS = 28

export type OfferPrice = { key: string; label: string; price: number; safe: SafePrices; risk: ReturnType<typeof priceRisk> }

export type Offers = {
  settings: GrowSettings
  /** Every linked option on sale. */
  models: OfferModel[]
  /** Linked options without stock. They come back when someone adds stock. */
  soldOut: OfferModel[]
  stockBySku: ReadonlyMap<string, number>
  /** Each product and pack on sale, at its lowest price when several listings sell it. */
  prices: OfferPrice[]
  warnings: OfferWarning[]
  /** Options on sale that no product is linked to, so nothing about them is checked. */
  unlinked: number
  /** The listings those options are in. */
  unlinkedItemIds: ReadonlySet<number>
  /** Null before the first reading. */
  readAt: string | null
}

type FlashRow = { start_at: string; end_at: string; items: Pick<FlashItem, "itemId" | "modelId" | "basePrice" | "flashPrice" | "result">[] }

/** Prices are read in the morning, while the 00:00 to 12:00 flash sale slot runs. */
const FLASH_LOOKBACK_MS = 3 * 86_400_000

/**
 * Shopee's price of an option, or its price without the dashboard's own flash
 * sale when that ran as prices were read: the flash price is Rp100 below the
 * real one and would make packs look dearer than single pieces.
 */
function withoutOwnFlashSale(sessions: FlashRow[]): (row: ShopeeModelPriceRow) => number {
  return (row) => {
    const price = Number(row.current_price)
    const readAt = Date.parse(row.read_at)
    for (const session of sessions) {
      if (Date.parse(session.start_at) > readAt || Date.parse(session.end_at) <= readAt) continue
      const item = session.items.find(
        (i) => i.itemId === Number(row.item_id) && i.modelId === Number(row.model_id) && i.result === "on" && i.flashPrice === price
      )
      if (item) return item.basePrice
    }
    return price
  }
}

type KitPartRow = { bundle_sku: string; component_sku: string; quantity: number }
type ListingMapRow = { item_id: number; model_id: number; sku: string | null; pack_size: string | null }

/** What one order from an ad costs for each listing, over the last 28 complete days. */
async function loadAdCosts(supabase: SupabaseClient, now: Date): Promise<(itemId: number) => number | null> {
  const today = jakartaDate(now)
  const [campaigns, days] = await Promise.all([
    loadCampaigns(supabase),
    loadCampaignAdDays(supabase, addDays(today, -AD_WINDOW_DAYS), addDays(today, -1)),
  ])
  const items = new Map(campaigns.map((row) => [Number(row.campaign_id), row.item_ids.map(Number)]))
  const totals = new Map<number, { spend: number; orders: number }>()
  for (const day of days) {
    for (const itemId of items.get(Number(day.campaign_id)) ?? []) {
      const total = totals.get(itemId) ?? { spend: 0, orders: 0 }
      total.spend += Number(day.spend)
      total.orders += Number(day.direct_orders)
      totals.set(itemId, total)
    }
  }
  return (itemId) => {
    const total = totals.get(itemId)
    return total ? adCostPerOrder(total.spend, total.orders) : null
  }
}

/**
 * A kit costs what its parts cost now: nobody updates its own saved cost when
 * a part changes. With a part that has no cost, the kit's cost is unknown too.
 */
function withKitCosts(saved: ReadonlyMap<string, number | null>, parts: KitPartRow[]): Map<string, number | null> {
  const costs = new Map(saved)
  for (const kit of new Set(parts.map((part) => part.bundle_sku))) {
    const prices = parts
      .filter((part) => part.bundle_sku === kit)
      .map((part) => Number(saved.get(part.component_sku) ?? 0) * Number(part.quantity))
    costs.set(kit, prices.every((price) => price > 0) ? prices.reduce((sum, price) => sum + price, 0) : null)
  }
  return costs
}

function toPriceList(models: OfferModel[], bundleSkus: ReadonlySet<string>): OfferPrice[] {
  const lowest = new Map<string, OfferModel>()
  const withAds = new Map<string, number>()
  const risks = new Map<string, OfferPrice["risk"]>()
  for (const model of models) {
    const key = `${model.sku}:${model.packs}`
    if (model.price < (lowest.get(key)?.price ?? Infinity)) lowest.set(key, model)
    // Judged per listing: the cheapest one may not be the one that pays for ads.
    const risk = priceRisk(model)
    if (risk && risks.get(key) !== "always") risks.set(key, risk)
    // A listing without ads of its own does not make the product cheaper to advertise.
    if (model.safe.withAds !== null) withAds.set(key, Math.max(withAds.get(key) ?? 0, model.safe.withAds))
  }
  const position = (model: OfferModel) => PRODUCT_ROWS.findIndex((row) => row.key === rowForSku(model.sku, bundleSkus))
  return [...lowest]
    .sort(([, a], [, b]) => position(a) - position(b) || a.name.localeCompare(b.name) || a.packs - b.packs)
    .map(([key, model]) => ({
      key,
      label: modelLabel(model),
      price: model.price,
      safe: { withAds: withAds.get(key) ?? null, asExtra: model.safe.asExtra },
      risk: risks.get(key) ?? null,
    }))
}

/** The latest prices and discounts, and everything about them that needs a look. */
export async function loadOffers(supabase: SupabaseClient, now: Date): Promise<Offers> {
  const [{ bundleSkus, costs: savedCosts, names }, kitParts, mapRows, priceRows, discountRows, stockRows, adCost, settings, flashRows] = await Promise.all([
    loadProducts(supabase),
    supabase
      .from("bundle_compositions")
      .select("bundle_sku, component_sku, quantity")
      .then((result) => must(result) as KitPartRow[]),
    fetchAllRows<ListingMapRow>(() =>
      supabase.from("shopee_listing_map").select("item_id, model_id, sku, pack_size").order("item_id").order("model_id")
    ).then(must),
    fetchAllRows<ShopeeModelPriceRow>(() =>
      supabase.from("shopee_model_prices").select("*").order("item_id").order("model_id")
    ).then(must),
    fetchAllRows<ShopeeDiscountRow>(() => supabase.from("shopee_discounts").select("*").order("discount_id")).then(must),
    supabase
      .from("stock_on_hand")
      .select("sku, current_stock")
      .then((result) => must(result) as { sku: string; current_stock: number }[]),
    loadAdCosts(supabase, now),
    loadSettings(supabase),
    supabase
      .from("shopee_flash_sales")
      .select("start_at, end_at, items")
      .eq("state", "booked")
      .gte("end_at", new Date(now.getTime() - FLASH_LOOKBACK_MS).toISOString())
      .then((result) => must(result) as FlashRow[]),
  ])
  const priceOf = withoutOwnFlashSale(flashRows)

  const costs = withKitCosts(savedCosts, kitParts)
  const linked = new Map(mapRows.map((row) => [`${Number(row.item_id)}:${Number(row.model_id)}`, row]))
  // A save that was cut off can leave rows of an older reading behind.
  const readAt = priceRows.reduce<string | null>(
    (newest, { read_at }) => (newest === null || Date.parse(read_at) > Date.parse(newest) ? read_at : newest),
    null
  )
  const latest = priceRows.filter((row) => row.read_at === readAt)
  const onSale = latest.filter((row) => Number(row.stock) > 0)
  const toModel = (row: ShopeeModelPriceRow): OfferModel[] => {
    const itemId = Number(row.item_id)
    const modelId = Number(row.model_id)
    const { sku, pack_size } = linked.get(`${itemId}:${modelId}`) ?? { sku: null, pack_size: null }
    if (!sku) return []
    const packs = getPackMultiplier(pack_size && isValidPackSize(pack_size) ? pack_size : DEFAULT_PACK_SIZE)
    const unitCost = costs.get(sku)
    const cost = unitCost ? Number(unitCost) * packs : null
    return [
      {
        itemId,
        modelId,
        sku,
        name: names.get(sku) ?? sku,
        isKit: bundleSkus.has(sku),
        parts: bundleSkus.has(sku)
          ? kitParts
              .filter((part) => part.bundle_sku === sku)
              .map((part) => ({ sku: part.component_sku, name: names.get(part.component_sku) ?? part.component_sku }))
          : [{ sku, name: names.get(sku) ?? sku }],
        packs,
        price: priceOf(row),
        stock: Number(row.stock),
        cost,
        safe: safePrices(cost, adCost(itemId), settings),
      },
    ]
  }
  const models = onSale.flatMap(toModel)

  const stockBySku = new Map(stockRows.map((row) => [row.sku, Number(row.current_stock)]))
  return {
    settings,
    models,
    soldOut: latest.filter((row) => Number(row.stock) <= 0).flatMap(toModel),
    stockBySku,
    prices: toPriceList(models, bundleSkus),
    warnings: checkOffers({
      models,
      discounts: discountRows.map((row) => ({ id: Number(row.discount_id), name: row.name, startAt: row.start_at, endAt: row.end_at, prices: row.prices })),
      stockBySku,
      now,
    }),
    unlinked: onSale.length - models.length,
    unlinkedItemIds: new Set(
      onSale.filter((row) => !linked.get(`${Number(row.item_id)}:${Number(row.model_id)}`)?.sku).map((row) => Number(row.item_id))
    ),
    readAt,
  }
}
