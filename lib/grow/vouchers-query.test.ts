import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { loadExtras } from "./extras-query"
import { loadOffers } from "./offers-query"
import { fakeSupabase } from "./test-helpers"
import { loadVouchers } from "./vouchers-query"

const NOW = new Date("2026-12-17T03:00:00Z")
const price = (item_id: number, current_price: number, model_id = 1, stock = 50) =>
  ({ item_id, model_id, original_price: current_price, current_price, stock, read_at: "2026-12-16T22:31:00Z" })
const voucher = (extra: Record<string, unknown> = {}) => ({
  id: "v1", name: "Add one more", code: "SHEEHEMAT", items: [{ itemId: 20, label: "Mask" }, { itemId: 30, label: "Plug" }], shown: "everyone", percent: null,
  amount: "15000", min_spend: "300000", quantity: 100, used: 4, start_at: "2026-12-13T03:00:00Z", end_at: "2026-12-31T16:59:00Z", state: "live",
  message: null, created_at: "2026-12-13T02:50:00Z", stopped_at: null, ...extra,
})
const gift = (extra: Record<string, unknown> = {}) => ({
  id: "g1", name: "Free plug", main_items: [{ itemId: 20, label: "Mask" }],
  extras: [{ itemId: 30, modelId: 1, label: "Plug", price: 0, normalPrice: 88_000, cost: 10_000 }, { itemId: 31, modelId: 1, label: "Case", price: 0, normalPrice: 50_000, cost: 12_000 }],
  per_order: 1, min_spend: 400_000, start_at: "2026-12-25T00:00:00Z", end_at: "2026-12-26T00:00:00Z", state: "live", message: null,
  created_at: "2026-12-15T00:00:00Z", stopped_at: null, ...extra,
})
const order = (id: string, order_date: string, lines: [string, number][]) => ({
  id, order_date, channel: "shopee", status: "paid", channel_fees: 1, external_status: null, source: "shopee_api",
  order_line_items: lines.map(([sku, selling_price]) => ({ sku, quantity: 1, pack_size: "single", selling_price, cost_per_unit_snapshot: null })),
})

const bundle = (extra: Record<string, unknown> = {}) => ({
  id: "b1", name: "Buy more", items: [{ itemId: 20, label: "Mask" }, { itemId: 30, label: "Plug" }], tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }],
  max_sets: 10, start_at: "2026-12-13T03:00:00Z", end_at: "2026-12-31T16:59:00Z", state: "live", message: null, created_at: "2026-12-13T02:50:00Z", stopped_at: null, ...extra,
})

async function load(overrides: Record<string, Record<string, unknown>[]> = {}) {
  const supabase = fakeSupabase({
    products: [
      { sku: "Lumi", name: "Mask", is_bundle: false, cost_per_unit: 62_000 },
      { sku: "Calmi", name: "Plug", is_bundle: false, cost_per_unit: 10_000 },
    ],
    shopee_listing_map: [
      { item_id: 20, model_id: 1, item_name: "Mask", sku: "Lumi", pack_size: "single" },
      { item_id: 30, model_id: 1, item_name: "Plug", sku: "Calmi", pack_size: "single" },
    ],
    shopee_model_prices: [price(20, 218_000), price(30, 88_000)],
    bundle_compositions: [], grow_settings: [], shopee_discounts: [], shopee_flash_sales: [], shopee_ad_campaigns: [], shopee_ad_daily: [], stock_on_hand: [],
    shopee_extras_offers: [], shopee_extras_log: [], shopee_extras_sales: [], shopee_vouchers: [], shopee_bundles: [], orders: [],
    ...overrides,
  }) as unknown as SupabaseClient
  const offers = await loadOffers(supabase, NOW)
  return loadVouchers(supabase, NOW, offers, await loadExtras(supabase, NOW, offers))
}

describe("loadVouchers", () => {
  it("lists vouchers newest first, with who did what and how often they were used", async () => {
    const { vouchers, open } = await load({
      shopee_vouchers: [voucher(), voucher({ id: "v2", name: "Old", items: null, percent: 5, state: "stopped", created_at: "2026-12-14T00:00:00Z", stopped_at: "2026-12-14T01:00:00Z" })],
      shopee_extras_log: [
        { id: 1, offer_id: null, voucher_id: "v1", at: "2026-12-13T02:50:00Z", who: "a@example.com", what: "Approved" },
        { id: 2, offer_id: "o1", voucher_id: null, at: "2026-12-13T02:50:00Z", who: "a@example.com", what: "Approved" },
      ],
    })
    expect(vouchers.map((row) => [row.id, row.status, row.items?.length ?? null])).toEqual([["v2", "stopped", null], ["v1", "running", 2]])
    expect(vouchers[1]).toMatchObject({ code: "SHEEHEMAT", amount: 15_000, minSpend: 300_000, used: 4, log: [{ id: 1, who: "a@example.com", what: "Approved" }] })
    expect(open).toEqual([
      { name: "Add one more", wholeShop: false, itemIds: [20, 30], percent: null, amount: 15_000, minSpend: 300_000, startAt: "2026-12-13T03:00:00Z", endAt: "2026-12-31T16:59:00Z" },
    ])
  })

  it("compares the orders that spent enough with the same number of days before", async () => {
    // It started during the 13th, so 14 to 16 December against 10 to 12 December.
    const orders = [
      order("a", "2026-12-13", [["Lumi", 218_000], ["Calmi", 88_000]]),
      order("b", "2026-12-16", [["Lumi", 218_000]]),
      order("c", "2026-12-17", [["Lumi", 436_000]]),
      order("d", "2026-12-10", [["Calmi", 88_000]]),
      order("e", "2026-12-09", [["Calmi", 88_000]]),
      order("g", "2026-12-14", [["Lumi", 218_000], ["Calmi", 88_000]]),
      order("f", "2026-12-14", [["Other", 900_000]]),
    ]
    const { vouchers, recent } = await load({ shopee_vouchers: [voucher()], orders })
    expect(vouchers[0].reach).toEqual({ days: 3, during: { orders: 2, reached: 1 }, before: { orders: 1, reached: 0 } })
    expect(recent).toHaveLength(6)
    expect(recent[0]).toEqual([{ sku: "Lumi", amount: 218_000, quantity: 1 }, { sku: "Calmi", amount: 88_000, quantity: 1 }])
  })

  it.each([
    ["it ran less than 3 whole days", { start_at: "2026-12-14T03:00:00Z" }],
    ["only some buyers could see it", { shown: "code" }],
    ["it never started", { state: "failed" }],
  ])("compares nothing when %s", async (_, change) => {
    expect((await load({ shopee_vouchers: [voucher(change)] })).vouchers[0].reach).toBeNull()
  })

  it("knows the gift deals that can meet a voucher, with their dearest gift", async () => {
    const { gifts } = await load({ shopee_extras_offers: [gift(), gift({ id: "g2", state: "stopped" }), gift({ id: "g3", min_spend: null })] })
    expect(gifts).toEqual([{ name: "Free plug", itemIds: [20], minSpend: 400_000, giftCost: 12_000, startAt: "2026-12-25T00:00:00Z", endAt: "2026-12-26T00:00:00Z" }])
  })

  it("counts whole days only", async () => {
    const days = async (change: Record<string, unknown>) => (await load({ shopee_vouchers: [voucher(change)] })).vouchers[0].reach?.days
    expect(await days({ start_at: "2026-12-12T17:00:00Z" })).toBe(4)
    expect(await days({ start_at: "2026-12-05T17:00:00Z", end_at: "2026-12-12T16:59:00Z" })).toBe(7)
    expect(await days({ start_at: "2026-12-05T17:00:00Z", end_at: "2026-12-12T10:00:00Z" })).toBe(6)
  })

  it("knows the checkout extras that can meet a voucher", async () => {
    const { extras } = await load({ shopee_extras_offers: [gift(), gift({ id: "x1", name: "Add one", min_spend: null, extras: [{ itemId: 30, modelId: 1, label: "Plug", price: 70_000, normalPrice: 88_000, cost: 10_000 }] })] })
    expect(extras).toEqual([
      { name: "Add one", mainItemIds: [20], extras: [{ itemId: 30, label: "Plug", price: 70_000, cost: 10_000 }], startAt: "2026-12-25T00:00:00Z", endAt: "2026-12-26T00:00:00Z" },
    ])
  })

  it("suggests a voucher until one for these products is open", async () => {
    expect((await load()).suggestion).toEqual({ wholeShop: false, itemIds: [30, 20], percent: null, amount: 15_000, minSpend: 300_000 })
    expect((await load({ shopee_vouchers: [voucher({ items: null })] })).suggestion).toBeNull()
    expect((await load({ shopee_vouchers: [voucher({ state: "stopped" })] })).suggestion).not.toBeNull()
  })

  it("knows which products belong to a listing", async () => {
    expect((await load()).skus).toEqual({ 20: ["Lumi"], 30: ["Calmi"] })
  })

  it("keeps counting a colour that sold out, and knows its price", async () => {
    const map = (model_id: number, sku: string, item_id = 20) => ({ item_id, model_id, item_name: "Mask", sku, pack_size: "single" })
    const { skus, soldOut } = await load({
      shopee_listing_map: [map(1, "Lumi"), map(2, "Calmi"), map(1, "Calmi", 30)],
      shopee_model_prices: [price(20, 218_000), price(20, 90_000, 2, 0), price(30, 88_000)],
    })
    expect(skus[20]).toEqual(["Lumi", "Calmi"])
    expect(soldOut).toEqual([expect.objectContaining({ itemId: 20, label: "Plug", price: 90_000, cost: 10_000 })])
  })
})

describe("bundles", () => {
  it("lists them newest first with their history, and the open ones for the voucher form", async () => {
    const { bundles, openBundles } = await load({
      shopee_bundles: [bundle(), bundle({ id: "b2", name: "Old", state: "stopped", created_at: "2026-12-14T00:00:00Z", stopped_at: "2026-12-14T01:00:00Z" })],
      shopee_extras_log: [
        { id: 1, offer_id: null, bundle_id: "b1", at: "2026-12-13T02:50:00Z", who: "a@example.com", what: "Approved" },
        { id: 2, offer_id: "o1", bundle_id: null, at: "2026-12-13T02:50:00Z", who: "a@example.com", what: "Approved" },
      ],
    })
    expect(bundles.map((row) => [row.id, row.status])).toEqual([["b2", "stopped"], ["b1", "running"]])
    expect(bundles[1]).toMatchObject({ name: "Buy more", maxSets: 10, log: [{ id: 1, who: "a@example.com", what: "Approved" }] })
    expect(openBundles).toEqual([
      { name: "Buy more", itemIds: [20, 30], tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }], startAt: "2026-12-13T03:00:00Z", endAt: "2026-12-31T16:59:00Z" },
    ])
  })

  it("compares the orders with enough pieces with the same number of days before", async () => {
    const many = (id: string, date: string, quantity: number) => {
      const made = order(id, date, [["Calmi", 88_000]])
      return { ...made, order_line_items: [{ ...made.order_line_items[0], quantity }] }
    }
    const orders = [many("a", "2026-12-14", 2), many("b", "2026-12-15", 1), many("c", "2026-12-11", 1), order("d", "2026-12-16", [["Calmi", 79_200], ["Lumi", 196_200]])]
    expect((await load({ shopee_bundles: [bundle()], orders })).bundles[0].reach).toEqual({
      days: 3, during: { orders: 3, reached: 2 }, before: { orders: 1, reached: 0 },
    })
    expect((await load({ shopee_bundles: [bundle({ state: "failed" })], orders })).bundles[0].reach).toBeNull()
  })

  it("keeps its products away from the other deals, and suggests only free ones", async () => {
    const tiers = [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }]
    expect((await load()).bundleSuggestion).toEqual({ itemIds: [30, 20], tiers })
    expect((await load({ shopee_bundles: [bundle({ items: [{ itemId: 20, label: "Mask" }] })] })).bundleSuggestion).toEqual({ itemIds: [30], tiers })
    expect((await load({ shopee_bundles: [bundle()] })).bundleSuggestion).toBeNull()
  })
})
