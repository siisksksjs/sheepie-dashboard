import { describe, expect, it, vi } from "vitest"

import { expectedArrival, forecastStock, type ForecastInput } from "./forecast"
import { fakeSupabase } from "./test-helpers"

const server = vi.hoisted(() => ({ client: null as unknown, recommendations: [] as Record<string, unknown>[] }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => server.client }))
vi.mock("@/lib/actions/orders", () => ({
  getReorderRecommendations: async () => ({ recommendations: server.recommendations }),
}))

const { getRestockForecast } = await import("./forecast-query")

const base: ForecastInput = {
  today: "2026-12-15", stock: 10, avgDaily: 1, incoming: [], leadDays: 41, slowestLeadDays: 78, bufferDays: 14, events: [], upliftPercent: 0,
}

describe("forecastStock", () => {
  it("gives the run-out date and the dates to order by", () => {
    expect(forecastStock(base)).toEqual({
      firstRunOut: "2026-12-25", gapDays: 0, finalRunOut: "2026-12-25", orderBy: "2026-10-31", worstOrderBy: "2026-09-24", overdue: true,
    })
  })

  it("finds the gap before a late shipment", () => {
    const incoming = [{ quantity: 20, expected: "2026-12-30", late: false }]
    expect(forecastStock({ ...base, incoming })).toMatchObject({ firstRunOut: "2026-12-25", gapDays: 5, finalRunOut: "2027-01-18" })
  })

  it("has no gap when a shipment lands in time", () => {
    const incoming = [{ quantity: 20, expected: "2026-12-20", late: false }]
    expect(forecastStock({ ...base, incoming })).toMatchObject({ firstRunOut: "2027-01-14", gapDays: 0, finalRunOut: "2027-01-14" })
  })

  it("counts a shipment expected today", () => {
    const incoming = [{ quantity: 20, expected: "2026-12-15", late: false }]
    expect(forecastStock({ ...base, incoming }).finalRunOut).toBe("2027-01-14")
  })

  it("sells faster on event days", () => {
    const events = [{ name: "x", start: "2026-12-16", end: "2026-12-16", kind: "other" as const }]
    expect(forecastStock({ ...base, upliftPercent: 100, events }).firstRunOut).toBe("2026-12-24")
  })

  it("says today when the stock is already gone", () => {
    expect(forecastStock({ ...base, stock: 0 })).toMatchObject({ firstRunOut: "2026-12-15", finalRunOut: "2026-12-15" })
    const incoming = [{ quantity: 5, expected: "2026-12-18", late: false }]
    expect(forecastStock({ ...base, stock: 0, incoming })).toMatchObject({
      firstRunOut: "2026-12-15", gapDays: 3, finalRunOut: "2026-12-22",
    })
  })

  it("is not thrown off by fractions of a unit", () => {
    expect(forecastStock({ ...base, stock: 1, avgDaily: 0.1 }).firstRunOut).toBe("2026-12-25")
  })

  it("gives no dates when nothing sells, or when the stock lasts over a year", () => {
    const none = { firstRunOut: null, gapDays: 0, finalRunOut: null, orderBy: null, worstOrderBy: null, overdue: false }
    expect(forecastStock({ ...base, avgDaily: 0 })).toEqual(none)
    expect(forecastStock({ ...base, stock: 400 })).toEqual(none)
  })

  it("is not overdue while there is time", () => {
    expect(forecastStock({ ...base, stock: 100 })).toMatchObject({ orderBy: "2027-01-29", overdue: false })
  })
})

describe("expectedArrival", () => {
  it("moves a shipment that should have arrived to a week from now", () => {
    expect(expectedArrival("2026-10-01", 41, "2026-12-15")).toEqual({ expected: "2026-12-22", late: true })
    expect(expectedArrival("2026-11-04", 41, "2026-12-15")).toEqual({ expected: "2026-12-15", late: false })
  })
})

describe("getRestockForecast", () => {
  const route = (sku: string, mode: "Air" | "Sea", extra = {}) => ({
    sku, mode, name: `Product ${sku}`, avgDaily: 2, learnedLeadDays: 41, slowestLeadDays: 78, leadMax: 42, buffer: 14, isFallback: false, ...extra,
  })
  const sale = (id: number, entry_date: string, quantity: number, movement_type = "OUT_SALE") => ({ id, sku: "A", entry_date, movement_type, quantity })

  it("puts stock, both speeds, shipments and events together", async () => {
    server.recommendations = [
      route("A", "Air", { learnedLeadDays: null, slowestLeadDays: null, leadMax: 10, buffer: 7, isFallback: true }),
      route("A", "Sea"),
      route("B", "Sea"),
    ]
    server.client = fakeSupabase({
      stock_on_hand: [{ sku: "A", current_stock: 500 }, { sku: "B", current_stock: 3 }],
      inventory_ledger: [sale(1, "2026-11-17", -99), sale(2, "2026-11-18", -100), sale(3, "2026-12-15T09:30:00+00:00", -20), sale(4, "2026-12-15T10:00:00+00:00", 8, "RETURN"), sale(5, "2026-12-01", 300, "IN_PURCHASE")],
      inventory_purchase_batches: [
        { id: "b1", order_date: "2026-12-01", shipping_mode: "sea", restock_status: "in_transit" },
        { id: "b2", order_date: "2026-12-10", shipping_mode: null, restock_status: "in_transit" },
        { id: "b3", order_date: "2026-10-01", shipping_mode: "sea", restock_status: "arrived" },
      ],
      inventory_purchase_batch_items: [
        { batch_id: "b1", sku: "A", quantity: 50 }, { batch_id: "b2", sku: "A", quantity: 5 }, { batch_id: "b3", sku: "A", quantity: 1_000 },
      ],
      grow_events: [
        { id: 1, name: "12.12", start_date: "2026-12-12", end_date: "2026-12-12", kind: "double_date" },
        { id: 2, name: "1.1", start_date: "2027-01-01", end_date: "2027-01-01", kind: "double_date" },
      ],
    })
    const [first, second] = await getRestockForecast(new Date("2026-12-15T03:00:00Z"))
    expect(first.sku).toBe("B")
    expect(second).toMatchObject({ sku: "A", name: "Product A", stock: 500, avgDaily: 2, recentDaily: 4 })
    expect(second.routes.map((r) => [r.mode, r.leadDays, r.slowestLeadDays, r.bufferDays, r.isFallback])).toEqual([
      ["Air", 10, 10, 7, true],
      ["Sea", 41, 78, 14, false],
    ])
    // An unknown shipping mode uses the slower route.
    expect(second.routes[0].incoming).toEqual([
      { quantity: 50, expected: "2027-01-11", late: false },
      { quantity: 5, expected: "2027-01-20", late: false },
    ])
    expect(second.routes[0].events).toEqual([{ name: "1.1", start: "2027-01-01", end: "2027-01-01", kind: "double_date" }])
  })
})
