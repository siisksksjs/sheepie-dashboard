import { describe, expect, it, vi } from "vitest"

import { addDays } from "@/lib/grow/dates"
import { fakeSupabase } from "@/lib/grow/test-helpers"

import { planRestock } from "./plan"
import { paymentText } from "./plan-text"
import { billsNow } from "./plan-view"

const server = vi.hoisted(() => ({ client: null as unknown }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => server.client }))

const { getRestockPlan } = await import("./plan-query")

const NOW = new Date("2026-12-22T03:00:00Z")
const TODAY = "2026-12-22"

type Row = Record<string, unknown>

let orderId = 0
function order(date: string, sku: string, price: number, extra: Row = {}, line: Row = {}): Row {
  orderId += 1
  return {
    id: String(orderId).padStart(5, "0"), order_date: `${date}T00:00:00+00:00`, status: "paid", channel: "shopee", channel_fees: 0,
    order_line_items: [{ sku, quantity: 1, pack_size: null, selling_price: price, ...line }],
    ...extra,
  }
}

const settings = (extra: Row = {}): Row => ({
  id: true, share_percent: 40, min_balance: "1000000", target_days: 60, lead_days: 41, slow_lead_days: 47, stop_days_before: 7,
  next_transfer_on: "2027-01-04", transfer_every_days: 14, manual_balance: "30000000", manual_balance_on: "2026-12-20",
  default_forwarder: "Antara", packaging_days: 25, freight_days: 2,
  ...extra,
})

/** `freight` for one piece: a box of one cubic metre holds 1,000 of them. */
const planRow = (sku: string, supplier: number | null, packaging: number | null, freight: number | null, extra: Row = {}): Row => ({
  sku, is_planned: true, carton_size: 10, min_quantity: 80, supplier_cost: supplier, packaging_cost: packaging, costs_checked_on: TODAY,
  freight_category: freight === null ? null : `At ${freight}`, box_varies: true, ships_inside: false,
  box_pieces: 1_000, box_length_cm: 100, box_width_cm: 100, box_height_cm: 100, ...extra,
})
const freightRate = (freight: number): Row => ({ id: `r${freight}`, forwarder: "Antara", category: `At ${freight}`, rate_per_m3: freight * 1_000 })

const product = (sku: string, name: string, cost: number | null = 100_000, variant: string | null = null): Row => ({
  sku, name, variant, cost_per_unit: cost,
})

const sale = (id: number, sku: string, entry_date: string, units: number): Row => ({
  id, sku, entry_date, movement_type: "OUT_SALE", quantity: -units,
})

const restock = (id: number, sku: string, entry_date: string, units: number): Row => ({
  id, sku, entry_date, movement_type: "IN_PURCHASE", quantity: units,
})

/** In stock from 11 to 30 June only, selling 100: 5 a day since 1 June. */
const calmiHistory = [restock(101, "Calmi-002", "2026-06-11", 100), sale(102, "Calmi-002", "2026-06-30T10:00:00+00:00", 100)]

const payment = (id: string, extra: Row = {}): Row => ({
  id, batch_id: null, kind: "other", invoice: null, amount: "1000", due_on: "2027-01-15", paid_on: null, in_balance_at: null,
  expense_ref: null, pocket_tick: null, is_estimate: false, note: null, forwarder: null, expected_amount: null, is_disputed: false, boxes: null, ...extra,
})

/** Calmi-002 has been out of stock for weeks and last sold 100 days ago. */
function shop(extra: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    restock_plan_settings: [settings()],
    restock_plan_products: [
      planRow("Calmi-002", 8_000, 2_000, 1000, { carton_size: 75, min_quantity: 75 }),
      planRow("Cervi-001", 200_000, 30_000, 28_000),
      planRow("Lumi-001", 40_000, 6_000, 8_000, { carton_size: 80, min_quantity: 80 }),
    ],
    restock_freight_rates: [1000, 28_000, 8_000].map(freightRate),
    restock_closures: [
      { id: "c1", name: "Chinese New Year", start_date: "2027-01-28", end_date: "2027-02-21", kind: "supplier_closed", uplift_percent: 0, is_confirmed: false },
    ],
    restock_payments: [],
    restock_balance_snapshots: [],
    products: [
      product("Calmi-002", "CalmiCloud Ear Plug", 6_000, "Blue"), product("Cervi-001", "CerviCloud Pillow"), product("Lumi-001", "LumiCloud Eye Mask"),
    ],
    bundle_compositions: [],
    orders: [
      order("2026-12-10", "Lumi-001", 150_000, { channel: "tokopedia", channel_fees: "60000" }, { quantity: 2 }),
      order("2026-12-15", "Cervi-001", 600_000, { status: "shipped" }),
      order("2026-12-15", "Lumi-001", 9_000_000, { status: "cancelled" }),
      order(TODAY, "Lumi-001", 9_000_000),
      order("2026-08-01", "Lumi-001", 9_000_000),
      order(addDays(TODAY, -100), "Calmi-002", 20_000),
    ],
    stock_on_hand: [{ sku: "Calmi-002", current_stock: 0 }, { sku: "Cervi-001", current_stock: "70" }, { sku: "Lumi-001", current_stock: 100 }],
    inventory_ledger: [sale(1, "Cervi-001", "2026-12-01", 28), sale(2, "Lumi-001", "2026-12-01", 56), ...calmiHistory],
    inventory_purchase_batches: [],
    inventory_purchase_batch_items: [],
    ...extra,
  }
}

async function plan(extra: Record<string, Row[]> = {}, options?: Parameters<typeof fakeSupabase>[1]) {
  server.client = fakeSupabase(shop(extra), options)
  return getRestockPlan(NOW)
}

const productOf = (data: Awaited<ReturnType<typeof plan>>, sku: string) => data.input?.products.find((p) => p.sku === sku)

describe("getRestockPlan", () => {
  it("builds the planner's input from stock, sales and settings", async () => {
    const data = await plan()
    expect(data.input).toMatchObject({
      today: TODAY, balance: 30_000_000, minBalance: 1_000_000, payments: [], leadDays: 41, slowLeadDays: 47, targetDays: 60, stopDaysBefore: 7, packagingDays: 25, freightDays: 2,
      closures: [{ name: "Chinese New Year", start: "2027-01-28", end: "2027-02-21", kind: "supplier_closed", upliftPercent: 0, confirmed: false }],
    })
    expect(data.input?.products).toEqual([
      // Sold only 100 days ago and never in stock lately, yet planned at its usual speed.
      { sku: "Calmi-002", name: "CalmiCloud Ear Plug · Blue", stock: 0, dailySales: 5, profitPerUnit: 9_000, supplierCost: 8_000, packagingCost: 2_000, freightBox: { cost: 1_000_000, pieces: 1_000, varies: true }, cartonSize: 75, minQuantity: 75, incoming: [] },
      { sku: "Cervi-001", name: "CerviCloud Pillow", stock: 70, dailySales: 1, profitPerUnit: 342_000, supplierCost: 200_000, packagingCost: 30_000, freightBox: { cost: 28_000_000, pieces: 1_000, varies: true }, cartonSize: 10, minQuantity: 80, incoming: [] },
      // Tokopedia counts; the cancelled order, today's and the old price do not.
      { sku: "Lumi-001", name: "LumiCloud Eye Mask", stock: 100, dailySales: 2, profitPerUnit: 66_000, supplierCost: 40_000, packagingCost: 6_000, freightBox: { cost: 8_000_000, pieces: 1_000, varies: true }, cartonSize: 80, minQuantity: 80, incoming: [] },
    ])
    expect(data.skipped).toEqual([])
    expect(data.productRows).toHaveLength(3)
    expect(data.closures).toHaveLength(1)
    expect(data.settings.share_percent).toBe(40)
  })

  it("takes the share of the last 30 days' payout once", async () => {
    // (240,000 + 600,000) / 30 days x 40% = 11,200 a day.
    const data = await plan()
    expect(data.monthlyBudget).toBe(336_000)
    expect(data.nextTransfer).toEqual({ date: "2027-01-04", amount: 156_800 })
    expect(data.input?.transfers.slice(0, 2)).toEqual([{ date: "2027-01-04", amount: 156_800 }, { date: "2027-01-18", amount: 156_800 }])
    const last = data.input?.transfers.at(-1)?.date ?? ""
    expect(last <= addDays(TODAY, 225) && addDays(last, 14) > addDays(TODAY, 225)).toBe(true)
  })

  it.each([TODAY, "2026-12-08"])("shows a transfer due today (rhythm from %s) without planning on it", async (next) => {
    const data = await plan({ restock_plan_settings: [settings({ next_transfer_on: next })] })
    expect(data.nextTransfer).toEqual({ date: TODAY, amount: 156_800 })
    expect(data.input?.transfers[0]).toEqual({ date: "2027-01-05", amount: 156_800 })
    expect(data.input?.transfers.every((transfer) => transfer.date > TODAY)).toBe(true)
  })

  it("reads every page of orders", async () => {
    const orders = Array.from({ length: 1_200 }, () => order("2026-12-10", "Lumi-001", 75_000))
    expect((await plan({ orders })).monthlyBudget).toBe(36_000_000)
  })

  it("uses the average since June with fewer than 14 days in stock, the recent speed from 14", async () => {
    // Since 25 Nov: Cervi was in stock for 13 days, Lumi for 14. Both also sold 100 in the first week of June.
    const june = (id: number, sku: string) => [restock(id, sku, "2026-06-01", 100), sale(id + 1, sku, "2026-06-07", 100)]
    const data = await plan({
      stock_on_hand: [{ sku: "Calmi-002", current_stock: 0 }, { sku: "Cervi-001", current_stock: 0 }, { sku: "Lumi-001", current_stock: -3 }],
      inventory_ledger: [
        ...june(1, "Cervi-001"), restock(3, "Cervi-001", "2026-11-25", 13), sale(4, "Cervi-001", "2026-12-07", 13),
        ...june(5, "Lumi-001"), restock(7, "Lumi-001", "2026-11-25", 42), sale(8, "Lumi-001", "2026-12-08", 42),
      ],
    })
    // 113 units over 7 + 13 days in stock.
    expect(productOf(data, "Cervi-001")?.dailySales).toBe(113 / 20)
    expect(productOf(data, "Lumi-001")).toMatchObject({ dailySales: 3, stock: 0 })
  })

  it("averages an out-of-stock product from 1 June up to today, returns taken off", async () => {
    const data = await plan({
      inventory_ledger: [
        // Before June: neither its units nor its days count.
        restock(1, "Calmi-002", "2026-05-01", 500), sale(2, "Calmi-002", "2026-05-31", 500),
        ...calmiHistory,
        // Back today for a few hours: 1 more day in stock, 15 sold of which 5 came back.
        restock(3, "Calmi-002", "2026-12-22T01:00:00+00:00", 15), sale(4, "Calmi-002", "2026-12-22T02:00:00+00:00", 15),
        { id: 5, sku: "Calmi-002", entry_date: "2026-12-22T02:30:00+00:00", movement_type: "RETURN", quantity: 5 },
      ],
      stock_on_hand: [{ sku: "Calmi-002", current_stock: 5 }, { sku: "Cervi-001", current_stock: 70 }, { sku: "Lumi-001", current_stock: 100 }],
    })
    // Fewer than 14 recent days in stock: (100 + 10) units over 20 + 1 days.
    expect(productOf(data, "Calmi-002")?.dailySales).toBe(110 / 21)
  })

  /** Breaks reads of the ledger from 1 June, from the given row on. */
  function breakLedger(rows: Row[], fromRow: number) {
    const client = fakeSupabase(shop({ inventory_ledger: rows }))
    server.client = {
      ...client,
      from: (table: string) => {
        const query = client.from(table)
        if (table !== "inventory_ledger") return query
        const gte = query.gte.bind(query)
        const range = query.range.bind(query)
        let sinceJune = false
        query.gte = (column, value) => {
          sinceJune ||= value === "2026-06-01"
          return gte(column, value)
        }
        query.range = (from, to) =>
          sinceJune && from >= fromRow
            ? (Promise.resolve({ data: null, error: { message: "ledger down" } }) as never)
            : range(from, to)
        return query
      },
    }
    return getRestockPlan(NOW)
  }

  it("rejects when the ledger read fails", async () => {
    await expect(breakLedger(calmiHistory, 0)).rejects.toThrow("ledger down")
  })

  it("rejects when the second page of the ledger fails", async () => {
    const rows = Array.from({ length: 1_001 }, (_, index) => sale(index, "Cervi-001", "2026-07-01", 1))
    await expect(breakLedger(rows, 1_000)).rejects.toThrow("ledger down")
  })

  it("splits a kit's sales over the parts its composition names", async () => {
    const data = await plan({
      products: [
        product("Calmi-002", "Calmi"), product("Cervi-001", "Cervi", 240_000), product("Lumi-001", "Lumi", 60_000), product("Kit", "Kit", null),
      ],
      bundle_compositions: [
        { bundle_sku: "Kit", component_sku: "Cervi-001", quantity: 1 }, { bundle_sku: "Kit", component_sku: "Lumi-001", quantity: 1 },
      ],
      orders: [order("2026-12-10", "Kit", 1_000_000)],
    })
    expect(productOf(data, "Cervi-001")?.profitPerUnit).toBe(800_000 - 258_000)
    expect(productOf(data, "Lumi-001")?.profitPerUnit).toBe(200_000 - 54_000)
  })

  it("counts 30 days of income, and 60 then 180 days of prices", async () => {
    const ago = (days: number) => addDays(TODAY, -days)
    const data = await plan({
      orders: [
        order(ago(30), "Calmi-002", 300_000), order(ago(31), "Calmi-002", 9_000_000),
        order(ago(60), "Lumi-001", 100_000), order(ago(61), "Lumi-001", 900_000),
        order(ago(180), "Cervi-001", 600_000), order(ago(181), "Cervi-001", 9_000_000),
      ],
    })
    expect(data.monthlyBudget).toBe(120_000)
    expect(productOf(data, "Lumi-001")?.profitPerUnit).toBe(100_000 - 54_000)
    expect(productOf(data, "Cervi-001")?.profitPerUnit).toBe(600_000 - 258_000)
  })

  it("expects shipments by the plan's lead time and lists those without a packaging or freight bill, with the reason", async () => {
    const data = await plan({
      inventory_purchase_batches: [
        { id: "b1", order_date: "2026-12-09", restock_status: "in_transit" },
        { id: "b2", order_date: "2026-10-01", restock_status: "in_transit" },
        { id: "b3", order_date: "2026-09-05", restock_status: "arrived" },
      ],
      inventory_purchase_batch_items: [
        { batch_id: "b1", sku: "Lumi-001", quantity: 240 },
        { batch_id: "b2", sku: "Cervi-001", quantity: "80" },
        { batch_id: "b2", sku: "Cozy-001", quantity: 40 },
        { batch_id: "b3", sku: "Lumi-001", quantity: 1_000 },
      ],
      restock_payments: [
        payment("p1", { batch_id: "b1", kind: "freight", paid_on: "2026-12-12", in_balance_at: "2026-12-13T00:00:00Z" }),
        payment("p2", { batch_id: "b2", kind: "supplier" }),
      ],
    })
    expect(productOf(data, "Lumi-001")?.incoming).toEqual([{ date: "2027-01-19", quantity: 240, late: false }])
    // Overdue: taken to be a week away, which is a guess.
    expect(productOf(data, "Cervi-001")?.incoming).toEqual([{ date: "2026-12-29", quantity: 80, late: true }])
    const late = { batchId: "b2", orderDate: "2026-10-01", arrivedOn: null, shippingMode: null, items: [{ sku: "Cervi-001", quantity: 80 }, { sku: "Cozy-001", quantity: 40 }] }
    expect(data.shipmentsWithoutFreight).toEqual([{ ...late, missing: ["Cozy-001 has no box size", "Cozy-001 has no freight category"] }])
    expect(data.shipmentsWithoutPackaging).toEqual([
      { ...late, missing: ["Cozy-001 has no packaging cost"] },
      // Its cost is known, but no bill was made.
      { batchId: "b1", orderDate: "2026-12-09", arrivedOn: null, shippingMode: null, items: [{ sku: "Lumi-001", quantity: 240 }], missing: [] },
    ])
  })

  it("keeps asking for the bills of a shipment received since the plan began, never of an older one", async () => {
    const goods = [{ sku: "Lumi-001", quantity: 50 }]
    const earlier = ["a", "b", "c", "d"]
    const batch = (id: string, order_date: string, arrival_date: string | null) =>
      ({ id, order_date, arrival_date, shipping_mode: "sea", restock_status: arrival_date ? "arrived" : "in_transit" })
    const data = await plan({
      inventory_purchase_batches: [
        // Arrived, freight still open, packaging paid before the plan began.
        batch("a", "2026-09-08", "2026-10-20"), batch("b", "2026-09-15", "2026-10-22"),
        batch("c", "2026-10-20", "2026-11-28"), batch("d", "2026-11-05", "2026-12-09"),
        batch("old", "2026-05-01", "2026-06-10"), batch("new", "2026-11-10", TODAY),
      ],
      inventory_purchase_batch_items: [...earlier, "old", "new"].map((batch_id) => ({ batch_id, ...goods[0] })),
      restock_payments: [...earlier, "new"].map((id) => payment(id, { batch_id: id, kind: "freight" })),
    })
    expect(data.shipmentsWithoutPackaging).toEqual([{ batchId: "new", orderDate: "2026-11-10", arrivedOn: TODAY, shippingMode: "sea", items: goods, missing: [] }])
    expect(data.shipmentsWithoutFreight).toEqual([])
    // It is in the stock count already.
    expect(productOf(data, "Lumi-001")?.incoming).toEqual([])
  })

  it("asks for the bills of a shipment that arrived before the plan began and was marked received only later", async () => {
    const batch = (id: string, arrival_processed_at: string | null) =>
      ({ id, order_date: "2026-11-08", arrival_date: "2026-12-20", shipping_mode: "sea", restock_status: "arrived", arrival_processed_at })
    const data = await plan({
      // 00:30 on 22 December and 23:30 the day before, in Jakarta.
      inventory_purchase_batches: [batch("late", "2026-12-21T17:30:00Z"), batch("before", "2026-12-21T16:30:00Z"), batch("unknown", null)],
      inventory_purchase_batch_items: ["late", "before", "unknown"].map((batch_id) => ({ batch_id, sku: "Lumi-001", quantity: 50 })),
    })
    const late = { batchId: "late", orderDate: "2026-11-08", arrivedOn: "2026-12-20", shippingMode: "sea", items: [{ sku: "Lumi-001", quantity: 50 }], missing: [] }
    expect(data.shipmentsWithoutPackaging).toEqual([late])
    expect(data.shipmentsWithoutFreight).toEqual([late])
  })

  it("never shows a sea price for a shipment by air", async () => {
    const reason = "Air freight is not calculated. Type the forwarder's bill"
    const data = await plan({
      inventory_purchase_batches: ["new", "edited"].map((id) => ({ id, order_date: "2026-12-21", shipping_mode: "air", restock_status: "in_transit" })),
      inventory_purchase_batch_items: ["new", "edited"].map((batch_id) => ({ batch_id, sku: "Lumi-001", quantity: 80 })),
      restock_payments: [
        payment("p1", { batch_id: "new", kind: "packaging" }), payment("p2", { batch_id: "edited", kind: "packaging" }),
        payment("p3", { batch_id: "edited", kind: "freight", is_estimate: true, amount: 640_000, forwarder: "Antara" }),
      ],
    })
    expect(data.shipmentsWithoutFreight).toMatchObject([{ batchId: "new", missing: [reason] }])
    expect(data.notUpdated).toEqual({ p3: { missing: [reason] } })
    // The old amount stays set aside until the real bill is typed.
    expect(data.input?.payments).toContainEqual({ date: "2027-01-15", amount: 640_000 })
  })

  it("does not ask for packaging that is known to cost nothing", async () => {
    const data = await plan({
      restock_plan_products: [planRow("Cervi-001", 200_000, 0, 28_000)],
      inventory_purchase_batches: [{ id: "b1", order_date: "2026-12-09", restock_status: "in_transit" }],
      inventory_purchase_batch_items: [{ batch_id: "b1", sku: "Cervi-001", quantity: 80 }],
    })
    expect(data.shipmentsWithoutPackaging).toEqual([])
    expect(data.shipmentsWithoutFreight).toHaveLength(1)
  })

  it("says which estimates could not be brought up to date", async () => {
    const estimate = (id: string, kind: string, extra: Row = {}) => payment(id, { batch_id: "b1", kind, is_estimate: true, amount: 2_400_000, ...extra })
    const data = await plan({
      inventory_purchase_batches: [{ id: "b1", order_date: "2026-12-21", restock_status: "in_transit" }],
      inventory_purchase_batch_items: [{ batch_id: "b1", sku: "Cervi-001", quantity: 80 }, { batch_id: "b1", sku: "Lumi-001", quantity: 80 }],
      restock_plan_products: [planRow("Cervi-001", 200_000, 30_000, 28_000), planRow("Lumi-001", null, 0, 8_000)],
      restock_payments: [
        estimate("supplier", "supplier", { paid_on: "2026-12-21" }), estimate("packaging", "packaging"),
        estimate("freight", "freight", { amount: 2_240_000, forwarder: "Antara" }), estimate("typed", "freight", { is_estimate: false }),
      ],
    })
    expect(data.notUpdated).toEqual({
      supplier: { checkPaid: true },
      freight: { now: 2_880_000 },
    })
  })

  it("keeps the higher amount of a disputed freight bill in the plan", async () => {
    const data = await plan({
      restock_payments: [payment("p1", { kind: "freight", due_on: "2026-12-10", amount: 500, expected_amount: "700", is_disputed: true, forwarder: "Antara" })],
    })
    expect(data.payments[0]).toMatchObject({ amount: 500, expectedAmount: 700, isDisputed: true, forwarder: "Antara", boxes: null })
    expect(data.input?.payments).toEqual([{ date: TODAY, amount: 700 }])
    expect(billsNow(data.payments, TODAY, "manual").due).toEqual({ count: 1, amount: 700 })
  })

  it("lists shipments on the way whose supplier payment is not recorded, without changing the plan", async () => {
    const shipped = {
      inventory_purchase_batches: [
        { id: "older", order_date: "2026-12-19", restock_status: "in_transit" },
        { id: "same-day", order_date: "2026-12-20", restock_status: "in_transit" },
        { id: "billed", order_date: "2026-12-21", restock_status: "in_transit" },
        { id: "arrived", order_date: "2026-12-21", restock_status: "arrived" },
      ],
      inventory_purchase_batch_items: ["older", "same-day", "billed", "arrived"].map((batch_id) => ({ batch_id, sku: "Cozy-001", quantity: 40 })),
      restock_payments: [
        payment("p1", { batch_id: "billed", kind: "supplier", paid_on: "2026-12-21", in_balance_at: "2026-12-21T09:00:00Z" }),
        payment("p2", { batch_id: "same-day", kind: "freight" }),
      ],
    }
    const data = await plan(shipped)
    expect(data.shipmentsWithoutSupplierPayment).toMatchObject([
      { batchId: "same-day", orderDate: "2026-12-20", items: [{ sku: "Cozy-001", quantity: 40 }] },
    ])
    expect(data.input?.payments).toEqual([{ date: "2027-01-15", amount: 1_000 }])

    const never = await plan({ ...shipped, restock_plan_settings: [settings({ manual_balance: null, manual_balance_on: null })] })
    expect(never.shipmentsWithoutSupplierPayment).toEqual([])
  })

  it("keeps every payment the balance does not show", async () => {
    const data = await plan({
      restock_payments: [
        payment("unpaid", { amount: "840000", due_on: "2026-12-29", invoice: "X1", is_estimate: true, note: "Cozy" }),
        payment("sent", { amount: 500, paid_on: "2026-12-21" }),
        payment("shown", { paid_on: "2026-12-01", in_balance_at: "2026-12-02T00:00:00Z", expense_ref: "e1" }),
      ],
    })
    expect(data.payments).toEqual([
      { id: "unpaid", batchId: null, kind: "other", invoice: "X1", amount: 840_000, dueOn: "2026-12-29", paidOn: null, inBalanceAt: null, expenseRef: null, pocketTick: null, isEstimate: true, note: "Cozy", forwarder: null, expectedAmount: null, isDisputed: false, boxes: null },
      expect.objectContaining({ id: "sent", amount: 500, paidOn: "2026-12-21" }),
    ])
    expect(data.input?.payments).toEqual([{ date: "2026-12-29", amount: 840_000 }, { date: TODAY, amount: 500 }])
  })

  it("does not repeat a colour that is already in the name", async () => {
    const data = await plan({ products: [product("Calmi-002", "CalmiCloud Earplug White", 6_000, "White"), product("Cervi-001", "CerviCloud Pillow", 1, "Standard"), product("Lumi-001", "Lumi Sleep Mask", 1, "Black")] })
    expect(Object.values(data.names)).toEqual(["CalmiCloud Earplug White", "CerviCloud Pillow", "Lumi Sleep Mask · Black"])
  })

  it("names every product and the shipment behind each open bill", async () => {
    const data = await plan({
      inventory_purchase_batches: [
        { id: "b1", order_date: "2026-12-09", restock_status: "in_transit" },
        { id: "b3", order_date: "2026-09-05", restock_status: "arrived", shipping_mode: "sea" },
        { id: "b4", order_date: "2026-08-01", restock_status: "arrived" },
      ],
      inventory_purchase_batch_items: [
        { batch_id: "b1", sku: "Lumi-001", quantity: 240 },
        { batch_id: "b3", sku: "Cervi-001", quantity: "90" },
        { batch_id: "b4", sku: "Cervi-001", quantity: 10 },
      ],
      restock_payments: [
        payment("arrived", { batch_id: "b3", kind: "freight" }),
        payment("closed", { batch_id: "b4", kind: "freight", paid_on: "2026-08-01", in_balance_at: "2026-08-02T00:00:00Z" }),
        payment("loose"),
      ],
    })
    expect(data.shipments).toEqual({ b3: { orderDate: "2026-09-05", shippingMode: "sea", items: [{ sku: "Cervi-001", quantity: 90 }] } })
    expect(data.names).toEqual({ "Calmi-002": "CalmiCloud Ear Plug · Blue", "Cervi-001": "CerviCloud Pillow", "Lumi-001": "LumiCloud Eye Mask" })
  })

  describe("payments already in the balance", () => {
    const ticked = (id: string, in_balance_at: string, extra: Row = {}) => payment(id, { paid_on: "2026-11-20", in_balance_at, ...extra })

    it("lists those of the last 30 days, the newest first", async () => {
      const data = await plan({
        restock_payments: [
          // Midnight in Jakarta on 22 November, 30 days ago, and the second before.
          ticked("edge", "2026-11-21T17:00:00+00:00"),
          ticked("older", "2026-11-21T16:59:59+00:00"),
          ticked("newest", "2026-12-22T02:00:00.5+00:00"),
          ticked("middle", "2026-12-10T00:00:00+00:00"),
          // Ticked together, as when a balance is typed in: the latest paid comes first.
          ticked("same-early", "2026-12-15T00:00:00+00:00", { paid_on: "2026-12-01" }),
          ticked("same-late", "2026-12-15T00:00:00+00:00", { paid_on: "2026-12-14" }),
          payment("unpaid"),
          payment("sent", { paid_on: "2026-12-21" }),
        ],
      })
      expect(data.recentlyInBalance.map((p) => p.id)).toEqual(["newest", "same-late", "same-early", "middle", "edge"])
      expect(data.payments.map((p) => p.id).sort()).toEqual(["sent", "unpaid"])
    })

    it("can be named by their shipment, also one that has arrived", async () => {
      const data = await plan({
        inventory_purchase_batches: [{ id: "b3", order_date: "2026-09-05", restock_status: "arrived" }],
        inventory_purchase_batch_items: [{ batch_id: "b3", sku: "Cervi-001", quantity: 90 }],
        restock_payments: [ticked("p1", "2026-12-20T00:00:00Z", { batch_id: "b3", kind: "freight", invoice: "MI1" })],
      })
      const [done] = data.recentlyInBalance
      expect(paymentText(done, data.shipments[done.batchId!], data.names, TODAY)).toEqual({
        title: "CerviCloud Pillow 90", detail: "Freight · ordered Sep 5 · invoice MI1",
      })
    })

    it("never reach the planner or the bill totals", async () => {
      const open = [payment("unpaid", { amount: 700, due_on: TODAY }), payment("sent", { amount: 50, paid_on: "2026-12-21" })]
      const without = await plan({ restock_payments: open })
      const data = await plan({ restock_payments: [...open, ticked("done", "2026-12-20T00:00:00Z", { amount: 9_000_000 })] })
      expect(data.recentlyInBalance).toHaveLength(1)
      expect(data.input).toEqual(without.input)
      expect(data.suggested).toEqual(without.suggested)
      expect(billsNow(data.payments, TODAY, "manual")).toEqual(billsNow(without.payments, TODAY, "manual"))
      expect(billsNow(data.payments, TODAY, "manual")).toMatchObject({ due: { count: 1, amount: 700 }, sent: { count: 1, amount: 50 }, later: { count: 0 } })
    })
  })

  it("comes with the plan worked out", async () => {
    const data = await plan()
    expect(data.suggested).toEqual(planRestock(data.input!))
  })

  const snapshot = (id: number, read_at: string, balance: string, extra: Row = {}): Row => ({
    id, read_at, source_updated_at: "2026-12-21T23:00:00+00:00", balance, income_through: "2026-12-20", expenses_through: "2026-12-21",
    share_percent: "45.00", next_split_on: "2027-01-01", next_split_amount: "200000", cash_now: "30000000", is_before_upload: false, is_before_settings: false, ...extra,
  })
  const noTyped = [settings({ manual_balance: null, manual_balance_on: null })]

  it("takes the newest reading of the finance pocket over a typed balance", async () => {
    const data = await plan({
      restock_balance_snapshots: [
        snapshot(1, "2026-12-22T01:00:00Z", "-250000"),
        snapshot(2, "2026-12-21T01:00:00Z", "99000000"),
      ],
    })
    expect(data.balance).toEqual({ source: "pocket", amount: -250_000, expensesThrough: "2026-12-21" })
    expect(data.input?.balance).toBe(-250_000)
    expect(data.pocket).toEqual({
      amount: -250_000, sharePercent: 45, readAt: "2026-12-22T01:00:00Z", incomeThrough: "2026-12-20", expensesThrough: "2026-12-21",
      isBeforeUpload: false, isBeforeSettings: false, nextSplitOn: "2027-01-01", nextSplitAmount: 200_000, cashNow: 30_000_000,
    })
  })

  describe("with finance's balance", () => {
    /** (240,000 + 600,000) / 30 days x 45%. */
    const DAILY = 12_600
    const pocket = (extra: Row = {}) => plan({ restock_balance_snapshots: [snapshot(1, "2026-12-22T01:00:00Z", "5000000", extra)] })

    it("plans on finance's share and on its money of each 1st, never on the transfers in Settings", async () => {
      const data = await pocket()
      expect(data.sharePercent).toBe(45)
      expect(data.monthlyBudget).toBe(30 * DAILY)
      // 21 to 31 December are 11 days.
      expect(data.input?.transfers.slice(0, 3)).toEqual([
        { date: "2027-01-01", amount: 200_000 + 11 * DAILY }, { date: "2027-02-01", amount: 31 * DAILY }, { date: "2027-03-01", amount: 28 * DAILY },
      ])
      expect(data.input?.transfers.every(({ date }) => date.endsWith("-01"))).toBe(true)
      expect(data.nextSplit).toEqual({ date: "2027-01-01", amount: 200_000 + 11 * DAILY, counted: 200_000 })
      expect(data.missedSplitOn).toBeNull()
    })

    it("does not count a split that is due but not in the reading", async () => {
      const data = await pocket({ next_split_on: "2026-12-01" })
      expect(data.missedSplitOn).toBe("2026-12-01")
      expect(data.input?.transfers[0]).toEqual({ date: "2027-01-01", amount: 31 * DAILY })
      expect(data.nextSplit).toEqual({ date: "2027-01-01", amount: 31 * DAILY, counted: null })
      expect(data.input?.balance).toBe(5_000_000)
    })

    it("goes by the expenses, not by when finance last wrote", async () => {
      expect((await pocket({ source_updated_at: "2026-10-01T00:00:00Z", expenses_through: "2026-12-15" })).balance?.source).toBe("pocket")
      expect((await pocket({ source_updated_at: "2026-12-22T00:00:00Z", expenses_through: "2026-12-14" })).balance?.source).toBe("manual")
    })
  })

  it("keeps finance's share and the typed rhythm with a typed balance and an old reading", async () => {
    const data = await plan({ restock_balance_snapshots: [snapshot(1, "2026-12-14T01:00:00Z", "5000000", { expenses_through: "2026-12-14" })] })
    expect(data.balance).toEqual({ source: "manual", amount: 30_000_000, asOf: "2026-12-20" })
    expect(data.sharePercent).toBe(45)
    expect(data.input?.transfers.slice(0, 2)).toEqual([{ date: "2027-01-04", amount: 14 * 12_600 }, { date: "2027-01-18", amount: 14 * 12_600 }])
    expect(data.nextSplit).toBeNull()
    expect(data.missedSplitOn).toBeNull()
  })

  it("uses the share in Settings before the first reading", async () => {
    const data = await plan()
    expect(data.pocket).toBeNull()
    expect(data.sharePercent).toBe(40)
  })

  describe("the marks of each balance", () => {
    const shipped = {
      inventory_purchase_batches: ["2026-12-19", "2026-12-20", "2026-12-21"].map((order_date) => ({ id: order_date, order_date, restock_status: "in_transit" })),
      inventory_purchase_batch_items: ["2026-12-19", "2026-12-20", "2026-12-21"].map((batch_id) => ({ batch_id, sku: "Cozy-001", quantity: 40 })),
    }
    const paid = (id: string, amount: number, extra: Row = {}) => payment(id, { amount, paid_on: "2026-12-19", ...extra })
    const marked = { in_balance_at: "2026-12-20T03:00:00Z" }
    const restock_payments = [
      paid("typed", 1, marked), paid("found", 2, { expense_ref: "2026-12-19|Shipping Cost" }), paid("both", 4, { ...marked, expense_ref: "2026-12-18|Shipping Cost" }),
      paid("yes", 8, { pocket_tick: true }), paid("no", 16, { ...marked, pocket_tick: false }), paid("none", 32), payment("unpaid", { amount: 64, due_on: TODAY }),
    ]
    const ids = (list: { id: string }[]) => list.map((p) => p.id).sort()
    const counted = (data: Awaited<ReturnType<typeof plan>>) => data.input!.payments.reduce((sum, { amount }) => sum + amount, 0)

    it("with a typed balance, takes off what that does not show", async () => {
      const data = await plan({ ...shipped, restock_payments })
      expect(data.balance?.source).toBe("manual")
      expect(ids(data.payments)).toEqual(["found", "none", "unpaid", "yes"])
      expect(ids(data.recentlyInBalance)).toEqual(["both", "no", "typed"])
      expect(counted(data)).toBe(2 + 8 + 32 + 64)
      expect(ids(data.tickedByTyping)).toEqual(["found", "none", "yes"])
      // The balance was typed on the 20th.
      expect(data.shipmentsWithoutSupplierPayment.map((s) => s.batchId)).toEqual(["2026-12-20", "2026-12-21"])
    })

    it("with finance's balance, takes off what that does not show", async () => {
      const restock_balance_snapshots = [snapshot(1, "2026-12-22T01:00:00Z", "25000000")]
      const data = await plan({ ...shipped, restock_payments, restock_balance_snapshots })
      expect(data.balance?.source).toBe("pocket")
      expect(ids(data.payments)).toEqual(["no", "none", "typed", "unpaid"])
      expect(ids(data.recentlyInBalance)).toEqual(["both", "found", "yes"])
      expect(counted(data)).toBe(1 + 16 + 32 + 64)
      // Typing a balance ticks for the typed one, whatever finance shows.
      expect(ids(data.tickedByTyping)).toEqual(["found", "none", "yes"])
      // Finance's expenses reach to the 21st, but it may enter a payment a week late.
      expect(data.shipmentsWithoutSupplierPayment.map((s) => s.batchId)).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"])
    })

    it("goes back to the typed marks when the reading is too old", async () => {
      const restock_balance_snapshots = [snapshot(1, "2026-12-22T01:00:00Z", "25000000", { expenses_through: "2026-12-01" })]
      const data = await plan({ ...shipped, restock_payments, restock_balance_snapshots })
      expect(data.balance?.source).toBe("manual")
      expect(counted(data)).toBe(2 + 8 + 32 + 64)
    })

    const withPocket = { restock_balance_snapshots: [snapshot(1, "2026-12-22T01:00:00Z", "25000000")] }

    it("lists those finance shows since the 1st of last month, the newest first", async () => {
      const found = (id: string, paid_on: string, day = paid_on) => payment(id, { paid_on, expense_ref: `${day}|Shipping Cost` })
      const data = await plan({
        restock_payments: [found("edge", "2026-11-01"), found("older", "2026-10-31"), found("entered later", "2026-10-30", "2026-11-08"), found("newest", "2026-12-21")],
        ...withPocket,
      })
      expect(data.recentlyInBalance.map((p) => p.id)).toEqual(["newest", "edge", "entered later"])
      expect(data.payments).toEqual([])
    })

    it("keeps one set by hand in reach, however long ago it was paid", async () => {
      const batch = { id: "b9", order_date: "2026-10-01", restock_status: "arrived" }
      const data = await plan({
        inventory_purchase_batches: [batch], inventory_purchase_batch_items: [{ batch_id: "b9", sku: "Cozy-001", quantity: 40 }],
        restock_payments: [
          // 40 days ago, and in the spring.
          payment("yes", { paid_on: "2026-11-12", pocket_tick: true, batch_id: "b9" }), payment("spring", { paid_on: "2026-04-01", pocket_tick: true }),
          payment("no", { paid_on: "2026-04-01", pocket_tick: false }),
        ],
        ...withPocket,
      })
      expect(data.recentlyInBalance.map((p) => p.id)).toEqual(["yes", "spring"])
      expect(data.payments.map((p) => p.id)).toEqual(["no"])
      expect(data.shipments.b9.items).toEqual([{ sku: "Cozy-001", quantity: 40 }])
    })
  })

  it("knows a reading from over 26 hours ago", async () => {
    const isOld = async (now: string) => {
      server.client = fakeSupabase(shop({ restock_balance_snapshots: [snapshot(1, "2026-12-20T23:00:00Z", "1")] }))
      return (await getRestockPlan(new Date(now))).isOldReading
    }
    expect(await isOld("2026-12-22T01:00:00Z")).toBe(false)
    expect(await isOld("2026-12-22T01:00:01Z")).toBe(true)
    expect((await plan()).isOldReading).toBe(false)
  })

  it("asks for a supplier payment from 7 days before finance's expenses end", async () => {
    const days = ["2026-12-13", "2026-12-14"]
    const data = await plan({
      inventory_purchase_batches: days.map((order_date) => ({ id: order_date, order_date, restock_status: "in_transit" })),
      inventory_purchase_batch_items: days.map((batch_id) => ({ batch_id, sku: "Cozy-001", quantity: 40 })),
      restock_balance_snapshots: [snapshot(1, "2026-12-22T01:00:00Z", "25000000")],
    })
    expect(data.shipmentsWithoutSupplierPayment.map((s) => s.batchId)).toEqual(["2026-12-14"])
  })

  it("gives no plan with only an old reading, but still says what that was", async () => {
    const data = await plan({
      restock_balance_snapshots: [snapshot(1, "2026-12-21T01:00:00Z", "25000000"), snapshot(2, "2026-12-22T01:00:00Z", "99000000", { expenses_through: "2026-12-14" })],
      restock_plan_settings: noTyped,
    })
    expect(data.balance).toBeNull()
    expect(data.input).toBeNull()
    expect(data.pocket).toMatchObject({ amount: 99_000_000, expensesThrough: "2026-12-14" })
  })

  it("counts the age of a typed balance in Jakarta days", async () => {
    server.client = fakeSupabase(shop({ restock_plan_settings: [settings({ manual_balance_on: "2026-12-15" })] }))
    // 17:00 UTC is already the next day in Jakarta.
    expect((await getRestockPlan(new Date("2026-12-22T16:59:59Z"))).balance?.source).toBe("manual")
    expect((await getRestockPlan(new Date("2026-12-22T17:00:00Z"))).balance).toBeNull()
  })

  it("gives no input without a usable balance, but everything else", async () => {
    const data = await plan({
      restock_plan_settings: [settings({ manual_balance: null, manual_balance_on: null })],
      restock_plan_products: [planRow("Cervi-001", null, 30_000, 28_000)],
      restock_payments: [payment("p1")],
    })
    expect(data.input).toBeNull()
    expect(data.suggested).toBeNull()
    expect(data.balance).toBeNull()
    expect(data.monthlyBudget).toBe(336_000)
    expect(data.nextTransfer).toEqual({ date: "2027-01-04", amount: 156_800 })
    expect(data.payments).toHaveLength(1)
    expect(data.closures).toHaveLength(1)
    expect(data.productRows).toHaveLength(1)
    expect(data.skipped).toEqual([{ sku: "Cervi-001", name: "CerviCloud Pillow", why: "no cost" }])
  })

  it("says why a planned product is left out, and plans the others", async () => {
    const data = await plan({
      restock_plan_products: [
        planRow("Boxed", 1_000, 500, 777),
        planRow("Calmi-002", 8_000, 2_000, 1000),
        planRow("Cervi-001", 500_000, 72_000, 28_000),
        planRow("Cervi-002", null, null, null, { is_planned: false }),
        planRow("Cozy-001", 1_000, null, 1000),
        planRow("Lumi-001", 40_000, 6_000, 8_000),
        planRow("Lumi-002", 40_000, 6_000, 8_000),
      ],
      products: [
        product("Calmi-002", "Calmi"), product("Cervi-001", "Cervi"), product("Cervi-002", "Case"),
        product("Cozy-001", "Cozy"), product("Lumi-001", "Lumi"), product("Lumi-002", "Apricot"), product("Boxed", "Boxed"),
      ],
      stock_on_hand: ["Boxed", "Calmi-002", "Cervi-001", "Cozy-001", "Lumi-001", "Lumi-002"].map((sku) => ({ sku, current_stock: 10 })),
      // Lumi-002 sells, but has had no paid order for 180 days.
      inventory_ledger: [sale(1, "Cervi-001", "2026-12-01", 28), sale(2, "Lumi-001", "2026-12-01", 56), sale(3, "Lumi-002", "2026-12-01", 28)],
    })
    expect(data.skipped).toEqual([
      // The forwarder has no rate for it.
      { sku: "Boxed", name: "Boxed", why: "no cost" },
      // Priced, but the ledger has no sale of it at all.
      { sku: "Calmi-002", name: "Calmi", why: "no sales" },
      // 600,000 net against 600,000 of costs earns nothing.
      { sku: "Cervi-001", name: "Cervi", why: "sells below cost" },
      { sku: "Cozy-001", name: "Cozy", why: "no cost" },
      { sku: "Lumi-002", name: "Apricot", why: "no sales" },
    ])
    expect(data.input?.products.map((p) => p.sku)).toEqual(["Lumi-001"])
    expect(data.productRows).toHaveLength(7)
  })

  describe("the products it does not order", () => {
    const active = (sku: string, name: string, extra: Row = {}): Row => ({ ...product(sku, name), status: "active", is_bundle: false, ...extra })
    const batch = (id: string, sku: string, quantity: number, extra: Row = {}) => ({
      restock_purchase: { id, order_date: "2026-11-25", arrival_date: null, arrival_processed_at: null, shipping_mode: "sea", restock_status: "in_transit", ...extra },
      item: { batch_id: id, sku, quantity },
    })
    const withOthers = (products: Row[], extra: Record<string, Row[]> = {}) => {
      const base = shop()
      return plan({ ...extra, products: [...base.products.map((row) => ({ ...row, status: "active", is_bundle: false })), ...products],
        stock_on_hand: [...base.stock_on_hand, ...(extra.stock_on_hand ?? [])], inventory_ledger: [...base.inventory_ledger, ...(extra.inventory_ledger ?? [])],
        restock_plan_products: [...base.restock_plan_products, ...(extra.restock_plan_products ?? [])] })
    }

    it("shows every active product with stock, goods on the way or a sale in 90 days, and leaves the plan as it is", async () => {
      const { restock_purchase, item } = batch("b1", "Coming", 50)
      const data = await withOthers(
        [active("Stocked", "Cozy", { variant: "Grey" }), active("Coming", "Case"), active("Sold", "Bolster"), active("Quiet", "Quiet"),
          active("Old", "Old", { status: "discontinued" }), active("Kit", "Kit", { is_bundle: true })],
        {
          stock_on_hand: [["Stocked", 90], ["Coming", 0], ["Sold", 0], ["Quiet", 0], ["Old", 5], ["Kit", 5]].map(([sku, current_stock]) => ({ sku, current_stock })),
          inventory_ledger: [
            restock(201, "Stocked", "2026-12-01", 90), restock(202, "Sold", "2026-09-03", 40), sale(203, "Sold", "2026-09-24", 40),
            restock(204, "Quiet", "2026-08-01", 4), sale(205, "Quiet", "2026-09-22", 4),
          ],
          inventory_purchase_batches: [restock_purchase], inventory_purchase_batch_items: [item],
          restock_plan_products: [planRow("Stocked", null, null, 1000, { is_planned: false })],
        },
      )
      expect(data.others.map(({ sku, name, stock, history }) => [sku, name, stock, history])).toEqual([
        ["Coming", "Case", 0, "new"], ["Sold", "Bolster", 0, "sold"], ["Stocked", "Cozy · Grey", 90, "stocked"],
      ])
      const [coming, sold, stocked] = data.others
      expect(coming).toMatchObject({ dailySales: 0, incoming: [{ date: "2027-01-05", quantity: 50, late: false }] })
      expect(coming.whyNot.text).toBe("No orders suggested: add its supplier cost, packaging cost, freight category and box size.")
      // 40 in 22 days: too long ago for a recent average.
      expect(sold.dailySales).toBeCloseTo(40 / 22, 1)
      expect(stocked.whyNot.text).toBe("No orders suggested: add its supplier cost and packaging cost.")

      const before = await plan()
      expect([data.input, data.suggested]).toEqual([before.input, before.suggested])
    })

    it("looks through the whole ledger before it calls a product new", async () => {
      const [spring, empty, fresh] = ["Spring", "Empty", "Fresh"]
      const rows = [spring, empty, fresh].map((sku, i) => batch(`b${i}`, sku, 5))
      const data = await withOthers([spring, empty, fresh].map((sku) => active(sku, sku)), {
        stock_on_hand: [spring, empty, fresh].map((sku) => ({ sku, current_stock: 0 })),
        inventory_ledger: [
          restock(301, spring, "2026-03-01", 5), sale(302, spring, "2026-04-01", 5),
          restock(303, empty, "2026-03-01", 5), { ...restock(304, empty, "2026-04-01", -5), movement_type: "ADJUSTMENT" },
        ],
        inventory_purchase_batches: rows.map((row) => row.restock_purchase), inventory_purchase_batch_items: rows.map((row) => row.item),
      })
      expect(data.others.map(({ sku, history, dailySales }) => [sku, history, dailySales])).toEqual([["Empty", "stocked", 0], ["Fresh", "new", 0], ["Spring", "sold", 0]])
    })

    it("lists one that is planned but cannot be, and one that is switched off", async () => {
      const data = await withOthers([active("Off", "Off"), active("Cheap", "Cheap")], {
        stock_on_hand: [{ sku: "Off", current_stock: 9 }, { sku: "Cheap", current_stock: 9 }],
        inventory_ledger: [restock(401, "Off", "2026-12-01", 9), restock(402, "Cheap", "2026-12-01", 30), sale(403, "Cheap", "2026-12-10", 21)],
        orders: [...shop().orders, order("2026-12-10", "Cheap", 1_000)],
        restock_plan_products: [planRow("Off", 1_000, 0, 1000, { is_planned: false }), planRow("Cheap", 5_000, 0, 1000)],
      })
      expect(data.others.map(({ sku, whyNot }) => [sku, whyNot.text])).toEqual([
        ["Cheap", "No orders suggested: it sells for less than it costs."], ["Off", "Orders are switched off in Settings."],
      ])
      expect(data.skipped).toEqual([{ sku: "Cheap", name: "Cheap", why: "sells below cost" }])
      expect(data.input?.products.map(({ sku }) => sku)).toEqual(["Calmi-002", "Cervi-001", "Lumi-001"])
    })

    it("shows them without a balance too", async () => {
      const data = await withOthers([active("Off", "Off")], {
        restock_plan_settings: [settings({ manual_balance: null, manual_balance_on: null })], stock_on_hand: [{ sku: "Off", current_stock: 9 }],
      })
      expect(data.input).toBeNull()
      expect(data.others.map(({ sku }) => sku)).toEqual(["Off"])
    })
  })

  it.each(Object.keys(shop()))("rejects when reading %s fails", async (table) => {
    await expect(plan({}, { failing: { [table]: "boom" } })).rejects.toThrow("boom")
  })

  it("rejects without a settings row", async () => {
    await expect(plan({ restock_plan_settings: [] })).rejects.toThrow("settings")
  })
})
