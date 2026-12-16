import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { ShopeeAdCampaignRow, ShopeeAdDailyRow, ShopeeAdShopDailyRow } from "@/lib/types/database.types"
import { QUALIFYING_SALES_STATUSES, resolveSalesUnitCost } from "@/supabase/functions/_shared/sales-metrics"
import { adDaysByListing } from "./conversion"
import { rowForListing, type ProductRowKey } from "./products"
import type { ProfitOrder } from "./profit"

export type DatedOrder = ProfitOrder & { date: string }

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
export function must<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message)
  return result.data as NonNullable<T>
}

export async function loadProducts(supabase: SupabaseClient) {
  const products = must(await supabase.from("products").select("sku, name, is_bundle, cost_per_unit")) as {
    sku: string
    name: string
    is_bundle: boolean
    cost_per_unit: number | null
  }[]
  return {
    bundleSkus: new Set(products.filter((product) => product.is_bundle).map((product) => product.sku)),
    costs: new Map(products.map((product) => [product.sku, product.cost_per_unit])),
    names: new Map(products.map((product) => [product.sku, product.name])),
  }
}

/** Which product each listing's ads belong to. */
export async function loadListingRows(supabase: SupabaseClient, bundleSkus: ReadonlySet<string>): Promise<Map<number, ProductRowKey | null>> {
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

export async function loadOrders(
  supabase: SupabaseClient,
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

export async function loadShopAdDays(supabase: SupabaseClient, from: string, to: string): Promise<ShopeeAdShopDailyRow[]> {
  return must(
    await fetchAllRows<ShopeeAdShopDailyRow>(() =>
      supabase.from("shopee_ad_shop_daily").select("*").gte("date", from).lte("date", to).order("date")
    )
  )
}

export async function loadCampaignAdDays(supabase: SupabaseClient, from: string, to: string): Promise<ShopeeAdDailyRow[]> {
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

export async function loadCampaigns(supabase: SupabaseClient): Promise<ShopeeAdCampaignRow[]> {
  return must(
    await fetchAllRows<ShopeeAdCampaignRow>(() => supabase.from("shopee_ad_campaigns").select("*").order("campaign_id"))
  )
}

/** Ad clicks and orders per day for each listing with its own campaigns. */
export async function loadListingAdDays(supabase: SupabaseClient, from: string, to: string) {
  const [campaigns, days] = await Promise.all([loadCampaigns(supabase), loadCampaignAdDays(supabase, from, to)])
  return adDaysByListing(
    campaigns.map((row) => ({ campaignId: Number(row.campaign_id), itemIds: row.item_ids.map(Number) })),
    days.map((row) => ({
      campaignId: Number(row.campaign_id),
      date: row.date,
      clicks: Number(row.clicks),
      directOrders: Number(row.direct_orders),
    }))
  )
}
