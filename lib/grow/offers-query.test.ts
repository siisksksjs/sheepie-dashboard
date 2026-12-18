import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { loadOffers } from "./offers-query"
import { fakeSupabase } from "./test-helpers"

const NOW = new Date("2026-12-16T01:00:00Z")
const READ_AT = "2026-12-15T22:31:00Z"

const price = (item_id: number, model_id: number, current_price: number, stock = 5) => ({
  item_id, model_id, original_price: current_price, current_price, stock, read_at: READ_AT,
})

function load(overrides: Record<string, Record<string, unknown>[]> = {}, failing: Record<string, string> = {}) {
  const tables = {
    products: [
      { sku: "Lumi-001", name: "LumiCloud Eyemask Blue", is_bundle: false, cost_per_unit: 64_308 },
      { sku: "Cervi-002", name: "CerviCloud Case", is_bundle: false, cost_per_unit: null },
      { sku: "Kit", name: "Silence & Darkness Kit", is_bundle: true, cost_per_unit: 81_399 },
    ],
    shopee_listing_map: [
      { item_id: 10, model_id: 1, sku: "Lumi-001", pack_size: "single" },
      { item_id: 10, model_id: 2, sku: "Lumi-001", pack_size: "bundle_2" },
      { item_id: 10, model_id: 3, sku: "Kit", pack_size: "single" },
      { item_id: 20, model_id: 0, sku: "Kit", pack_size: "single" },
      { item_id: 30, model_id: 0, sku: "Cervi-002", pack_size: "single" },
    ],
    shopee_model_prices: [price(10, 1, 218_000), price(10, 2, 426_000), price(10, 3, 306_000), price(20, 0, 299_000), price(30, 0, 250_000), price(99, 9, 1)],
    bundle_compositions: [],
    grow_settings: [],
    shopee_discounts: [], shopee_flash_sales: [],
    shopee_ad_campaigns: [
      { campaign_id: 1, item_ids: [10], status: "ongoing" },
      { campaign_id: 2, item_ids: [10], status: "paused" },
    ],
    shopee_ad_daily: [
      { campaign_id: 1, date: "2026-12-15", spend: 300_000, direct_orders: 7 },
      { campaign_id: 2, date: "2026-11-18", spend: 153_370, direct_orders: 3 },
      // Today and older days do not count.
      { campaign_id: 1, date: "2026-12-16", spend: 900_000, direct_orders: 0 },
      { campaign_id: 1, date: "2026-11-17", spend: 900_000, direct_orders: 0 },
    ],
    stock_on_hand: [{ sku: "Lumi-001", current_stock: 60 }],
    ...overrides,
  }
  return loadOffers(fakeSupabase(tables, { failing }) as unknown as SupabaseClient, NOW)
}

describe("loadOffers", () => {
  it("gives every mapped option its safe prices, with ads shared over the orders they brought", async () => {
    const { prices, warnings, unlinked, readAt } = await load()
    expect(unlinked).toBe(1)
    expect(readAt).toBe(READ_AT)
    expect(warnings).toEqual([])
    expect(prices).toEqual([
      { key: "Cervi-002:1", label: "CerviCloud Case", price: 250_000, safe: { withAds: null, asExtra: null }, risk: null },
      // (64,308 + 45,337) / 0.72 and 64,308 / 0.72
      { key: "Lumi-001:1", label: "LumiCloud Eyemask Blue", price: 218_000, safe: { withAds: 153_000, asExtra: 90_000 }, risk: null },
      // One order pays for one ad, however many are in the pack.
      { key: "Lumi-001:2", label: "LumiCloud Eyemask Blue, pack of 2", price: 426_000, safe: { withAds: 242_000, asExtra: 179_000 }, risk: null },
      // Sold in two listings: the lowest price counts, with the ads of the listing that has them.
      { key: "Kit:1", label: "Silence & Darkness Kit", price: 299_000, safe: { withAds: 177_000, asExtra: 114_000 }, risk: null },
    ])
  })

  it("shows the price without the dashboard's own flash sale that ran when prices were read", async () => {
    const session = (start_at: string, end_at: string, state = "booked") => ({
      timeslot_id: 1, flash_sale_id: 900, start_at, end_at, state,
      items: [{ itemId: 10, modelId: 1, label: "Mask", basePrice: 218_000, flashPrice: 217_900, stock: 1, result: "on", reason: null, left: null }],
    })
    const read = async (sessions: Record<string, unknown>[]) =>
      (await load({ shopee_model_prices: [price(10, 1, 217_900), price(10, 2, 426_000)], shopee_flash_sales: sessions })).prices.find((p) => p.key === "Lumi-001:1")?.price
    expect(await read([session("2026-12-15T17:00:00Z", "2026-12-16T05:00:00Z")])).toBe(218_000)
    // Not running when prices were read, removed, or another price: Shopee's price stays.
    expect(await read([session("2026-12-15T23:00:00Z", "2026-12-16T05:00:00Z")])).toBe(217_900)
    expect(await read([session("2026-12-15T17:00:00Z", "2026-12-16T05:00:00Z", "removed")])).toBe(217_900)
    expect(await read([])).toBe(217_900)
  })

  it("has nothing to show before the first reading", async () => {
    expect(await load({ shopee_model_prices: [] })).toMatchObject({ prices: [], warnings: [], unlinked: 0, readAt: null })
  })

  it("takes a kit's cost from its parts, since the saved cost can be old", async () => {
    const parts = (quantity: number) => [
      { bundle_sku: "Kit", component_sku: "Lumi-001", quantity },
      { bundle_sku: "Kit", component_sku: "Lumi-001", quantity: 1 },
    ]
    const kit = async (bundle_compositions: Record<string, unknown>[]) =>
      (await load({ bundle_compositions })).prices.find(({ key }) => key === "Kit:1")?.safe.asExtra
    // 3 x 64,308 / 0.72
    expect(await kit(parts(2))).toBe(268_000)
    // A part without a cost: the old saved cost would look safe when it is not.
    expect(await kit([...parts(2), { bundle_sku: "Kit", component_sku: "Cervi-002", quantity: 1 }])).toBeNull()
  })

  it("uses the saved fee and packaging cost", async () => {
    const { prices, settings } = await load({ grow_settings: [{ id: true, fee_percent: 20, packaging_cost: 5_000 }] })
    expect(settings).toEqual({ feeRate: 0.2, packagingCost: 5_000 })
    // (64,308 + 45,337 + 5,000) / 0.8 and 64,308 / 0.8
    expect(prices.find(({ key }) => key === "Lumi-001:1")?.safe).toEqual({ withAds: 144_000, asExtra: 81_000 })
  })

  it("leaves out options Shopee has no stock of", async () => {
    const { prices, unlinked } = await load({ shopee_model_prices: [price(10, 1, 218_000), price(10, 2, 426_000, 0), price(99, 9, 1, 0)] })
    expect(prices.map(({ key }) => key)).toEqual(["Lumi-001:1"])
    expect(unlinked).toBe(0)
  })

  it("flags a row only for a listing that really sells too low", async () => {
    // The listing without ads is cheaper, but only the other one pays for ads.
    const risk = async (withAds: number, withoutAds: number) =>
      (await load({ shopee_model_prices: [price(10, 3, withAds), price(20, 0, withoutAds)] })).prices[0].risk
    expect(await risk(306_000, 150_000)).toBeNull()
    expect(await risk(170_000, 160_000)).toBe("ads")
    expect(await risk(306_000, 100_000)).toBe("always")
  })

  it("ignores prices left over from an older reading", async () => {
    const { prices, readAt } = await load({
      shopee_model_prices: [{ ...price(10, 1, 1_000), read_at: "2026-12-10T22:31:00Z" }, price(10, 2, 426_000)],
    })
    expect(prices.map(({ key }) => key)).toEqual(["Lumi-001:2"])
    expect(readAt).toBe(READ_AT)
  })

  it("warns when a part of a kit on sale has run out", async () => {
    const { warnings } = await load({
      shopee_model_prices: [price(20, 0, 299_000)],
      bundle_compositions: [{ bundle_sku: "Kit", component_sku: "Lumi-001", quantity: 1 }],
      stock_on_hand: [{ sku: "Lumi-001", current_stock: 0 }, { sku: "Kit", current_stock: 0 }],
    })
    expect(warnings.map(({ key }) => key)).toEqual(["sold_out:Lumi-001"])
  })

  it("passes stock and discounts to the checks", async () => {
    const { warnings } = await load({
      stock_on_hand: [{ sku: "Lumi-001", current_stock: 0 }],
      shopee_discounts: [
        { discount_id: 5, name: "promo", start_at: READ_AT, end_at: "2026-12-17T05:00:00Z", prices: [{ itemId: 10, modelId: 1, price: 218_000 }], read_at: READ_AT },
      ],
    })
    expect(warnings.map((warning) => warning.kind)).toEqual(["sold_out", "discount_ending"])
  })

  it("fails loudly when a table cannot be read", async () => {
    await expect(load({}, { stock_on_hand: "down" })).rejects.toThrow("down")
  })
})
