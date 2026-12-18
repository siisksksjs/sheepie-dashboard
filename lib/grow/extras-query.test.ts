import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { loadExtras } from "./extras-query"
import { fakeSupabase } from "./test-helpers"

const NOW = new Date("2026-12-16T07:00:00Z")
const price = (item_id: number, model_id: number, current_price: number, stock = 50) =>
  ({ item_id, model_id, original_price: current_price, current_price, stock, read_at: "2026-12-15T22:31:00Z" })
const offer = (extra: Record<string, unknown> = {}) => ({
  id: "o1", name: "Pillow + mask", main_items: [{ itemId: 10, label: "Pillow" }],
  extras: [{ itemId: 20, modelId: 2, label: "Apricot", price: 179_000, normalPrice: 218_000, cost: 62_000 }],
  per_order: 1, min_spend: null, start_at: "2026-12-10T00:00:00Z", end_at: "2026-12-30T00:00:00Z", state: "live", deal_id: 77, message: null,
  created_at: "2026-12-09T00:00:00Z", stopped_at: null, ...extra,
})

function load(overrides: Record<string, Record<string, unknown>[]> = {}) {
  const tables = {
    products: [
      { sku: "Cervi-001", name: "CerviCloud", is_bundle: false, cost_per_unit: 257_720 },
      { sku: "Lumi-002", name: "LumiCloud Apricot", is_bundle: false, cost_per_unit: 62_000 },
      { sku: "Kit", name: "Silence Kit", is_bundle: true, cost_per_unit: 1 },
    ],
    shopee_listing_map: [
      { item_id: 10, model_id: 1, item_name: "Sheepie CerviCloud Bantal Leher Ergonomis", sku: "Cervi-001", pack_size: "single" },
      { item_id: 20, model_id: 2, item_name: "Sheepie LumiCloud", sku: "Lumi-002", pack_size: "single" },
      { item_id: 20, model_id: 3, item_name: "Sheepie LumiCloud", sku: "Lumi-002", pack_size: "bundle_2" },
      { item_id: 20, model_id: 4, item_name: "Sheepie LumiCloud", sku: "Kit", pack_size: "single" },
      { item_id: 21, model_id: 0, item_name: "Sheepie LumiCloud Second Listing", sku: "Lumi-002", pack_size: "single" },
      { item_id: 40, model_id: 0, item_name: "Sheepie Silence Kit Hemat", sku: "Kit", pack_size: "single" },
    ],
    shopee_model_prices: [price(10, 1, 838_000), price(20, 2, 218_000), price(20, 3, 410_000), price(20, 4, 306_000), price(21, 0, 220_000), price(40, 0, 299_000)],
    bundle_compositions: [{ bundle_sku: "Kit", component_sku: "Lumi-002", quantity: 1 }],
    grow_settings: [], shopee_discounts: [], shopee_flash_sales: [], shopee_ad_campaigns: [], shopee_ad_daily: [],
    stock_on_hand: [{ sku: "Lumi-002", current_stock: 153 }, { sku: "Cervi-001", current_stock: 78 }],
    shopee_extras_offers: [], shopee_extras_log: [], shopee_extras_sales: [], shopee_bundles: [],
    ...overrides,
  }
  return loadExtras(fakeSupabase(tables) as unknown as SupabaseClient, NOW)
}

describe("loadExtras", () => {
  it("lists what can be sold, with names that tell listings apart", async () => {
    const { catalog, suggestion } = await load()
    expect(catalog.listings).toEqual([
      { itemId: 10, label: "CerviCloud pillow", price: 838_000, hasUnlinked: false },
      { itemId: 20, label: "LumiCloud eye mask", price: 218_000, hasUnlinked: false },
      { itemId: 21, label: "LumiCloud eye mask (Sheepie LumiCloud Second Listing)", price: 220_000, hasUnlinked: false },
      { itemId: 40, label: "Silence Kit", price: null, hasUnlinked: false },
    ])
    expect(catalog.options.find((option) => option.modelId === 2)).toEqual({
      itemId: 20, modelId: 2, label: "LumiCloud Apricot", listing: "LumiCloud eye mask", isKit: false, packs: 1, price: 218_000, cost: 62_000, lowest: 87_000, withAds: null, counted: 153,
    })
    expect(catalog.options.find((option) => option.modelId === 3)).toMatchObject({ packs: 2, cost: 124_000, counted: 153 })
    expect(catalog.options.find((option) => option.modelId === 4)).toMatchObject({ isKit: true, counted: null })
    expect(suggestion).toEqual({ mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000 }] })
  })

  it("knows a gift deal from a checkout extra", async () => {
    const gift = offer({ id: "g1", min_spend: 800_000, extras: [{ itemId: 20, modelId: 2, label: "Apricot", price: 0, normalPrice: 218_000, cost: 62_000 }] })
    const { offers, catalog } = await load({ shopee_extras_offers: [gift, offer()] })
    expect(offers.map((row) => [row.id, row.minSpend])).toEqual([["g1", 800_000], ["o1", null]])
    expect(catalog.feeRate).toBe(0.28)
  })

  it("says which listings have options without a product", async () => {
    const { catalog } = await load({ shopee_model_prices: [price(10, 1, 838_000), price(10, 7, 1), price(20, 2, 218_000), price(20, 9, 1, 0)] })
    expect(catalog.listings.map((row) => [row.itemId, row.hasUnlinked])).toEqual([[10, true], [20, false]])
    expect(catalog.packagingCost).toBe(0)
  })

  it("also lists a listing that no product is linked to, so nothing can pass it by", async () => {
    const { catalog } = await load({ shopee_model_prices: [price(10, 1, 838_000), price(99, 1, 400_000)] })
    expect(catalog.listings[1]).toEqual({ itemId: 99, label: "Listing 99", price: null, hasUnlinked: true })
  })

  it("keeps the products of an open bundle busy", async () => {
    const bundle = {
      id: "b1", name: "Buy more", items: [{ itemId: 20, label: "Mask" }], tiers: [{ pieces: 2, percent: 5 }], max_sets: 10, start_at: "2026-12-10T00:00:00Z",
      end_at: "2026-12-30T00:00:00Z", state: "live", message: null, created_at: "2026-12-09T00:00:00Z", stopped_at: null,
    }
    const { open, suggestion, giftSuggestion } = await load({ shopee_bundles: [bundle, { ...bundle, id: "b2", state: "stopped" }] })
    expect(open).toEqual([{ name: "Buy more", itemIds: [20], startAt: "2026-12-10T00:00:00Z", endAt: "2026-12-30T00:00:00Z" }])
    expect(suggestion?.extras[0]?.itemId).not.toBe(20)
    expect(giftSuggestion?.extras[0]?.itemId).not.toBe(20)
  })

  it("suggests a gift only while its products are free", async () => {
    expect((await load()).giftSuggestion).toEqual({ mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 0 }], minSpend: 800_000 })
    expect((await load({ shopee_extras_offers: [offer()] })).giftSuggestion).toBeNull()
  })

  it("shows how each offer does, newest first, with who did what", async () => {
    const order = (status: string, channel_fees: number | null) =>
      ({ status, channel_fees, order_line_items: [{ quantity: 1, selling_price: 838_000 }, { quantity: 1, selling_price: 179_000 }] })
    const sale = (order_id: string, is_extra: boolean, orders: unknown) =>
      ({ order_id, offer_id: "o1", item_id: is_extra ? 20 : 10, model_id: is_extra ? 2 : 1, is_extra, quantity: 1, price: is_extra ? 179_000 : 838_000, orders })
    const { offers, open, suggestion } = await load({
      shopee_extras_offers: [offer(), offer({ id: "o2", name: "Old", state: "stopped", stopped_at: "2026-12-12T00:00:00Z", created_at: "2026-12-12T00:00:00Z", deal_id: 78 })],
      shopee_extras_log: [
        { id: 1, offer_id: "o1", at: "2026-12-09T00:00:00Z", who: "a@example.com", what: "Approved" },
        { id: 2, offer_id: "o1", at: "2026-12-09T00:00:05Z", who: "a@example.com", what: "On Shopee" },
        { id: 3, offer_id: null, at: "2026-12-09T00:00:05Z", who: "a@example.com", what: "Set the fee" },
      ],
      shopee_extras_sales: [
        sale("a", false, order("paid", 203_400)), sale("a", true, order("paid", 203_400)),
        sale("b", false, order("shipped", null)), sale("c", true, order("cancelled", 0)),
      ],
    })
    expect(offers.map(({ id, status }) => [id, status])).toEqual([["o2", "stopped"], ["o1", "running"]])
    // 203,400 of 1,017,000 is 20%.
    expect(offers[1].result).toEqual({ mainOrders: 2, takenOrders: 1, units: 1, profit: 179_000 * 0.8 - 62_000 })
    expect(offers[1].log.map((entry) => entry.what)).toEqual(["Approved", "On Shopee"])
    expect(open).toEqual([{ name: "Pillow + mask", itemIds: [10, 20], startAt: "2026-12-10T00:00:00Z", endAt: "2026-12-30T00:00:00Z" }])
    // The pillow and that eye mask listing are taken, so the next pair is suggested.
    expect(suggestion).toBeNull()
  })
})
