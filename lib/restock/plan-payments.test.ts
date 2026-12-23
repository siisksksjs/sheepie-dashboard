import type { SupabaseClient } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"

import type { Goods } from "./plan-bills"
import { namesOf, recalculateFreight, recordFreightBill, syncBatchPayments } from "./plan-payments"

type Row = Record<string, unknown>

/** 22 December 2026, 10:00 in Jakarta. */
const NOW = new Date("2026-12-22T03:00:00Z")

let payments: Row[]
let settings: Row
let products: Row[]
let rates: Row[]
let batches: Row[]
let batchItems: Row[]
let snapshots: Row[]
const names = [{ sku: "Cervi-001", name: "CerviCloud Pillow", variant: null }, { sku: "Cervi-002", name: "CerviCloud Case", variant: null }]

const client = (failing: Record<string, string> = {}) =>
  fakeSupabase(
    { products: names, restock_balance_snapshots: snapshots, restock_payments: payments, restock_plan_settings: [settings], restock_plan_products: products, restock_freight_rates: rates, inventory_purchase_batches: batches, inventory_purchase_batch_items: batchItems },
    { failing }
  ) as unknown as SupabaseClient

const cervi = (quantity: number) => [{ sku: "Cervi-001", quantity }]
/** The order date the shipment has until the next edit. */
let ordered: string
const create = (items = cervi(90), orderDate = "2026-12-22", db = client(), shippingMode: "air" | "sea" = "sea") => {
  ordered = orderDate
  return syncBatchPayments(db, { id: "b1", orderDate, items, shippingMode, isNew: true }, NOW)
}
/** An edit of a shipment that held 90 pillows by sea. */
const BEFORE: Goods = { items: cervi(90), shippingMode: "sea" }
const edit = (items = cervi(80), orderDate = "2026-12-22", shippingMode: "air" | "sea" = "sea", before: Goods | null = BEFORE) => {
  const old = before && { ...before, orderDate: ordered }
  ordered = orderDate
  return syncBatchPayments(client(), { id: "b1", orderDate, items, shippingMode, isNew: false, before: old }, NOW)
}

/** Nothing can be added, only changed. */
const noInsert = () => {
  const db = client()
  return { from(table: string) {
    const query = db.from(table)
    return table === "restock_payments" ? Object.assign(query, { insert: () => client({ restock_payments: "boom" }).from(table).insert({}) }) : query
  } } as unknown as SupabaseClient
}

const of = (kind: string) => payments.filter((row) => row.kind === kind)
const one = (kind: string) => {
  expect(of(kind)).toHaveLength(1)
  return of(kind)[0]
}

const row = (values: Row): Row => ({
  id: "p1", batch_id: "b1", kind: "freight", invoice: null, amount: 1_000_000, due_on: "2027-02-01",
  paid_on: null, in_balance_at: null, expense_ref: null, pocket_tick: null, is_estimate: true, note: null,
  forwarder: "Antara", expected_amount: 1_000_000, is_disputed: false, boxes: null, ...values,
})

const NO_BOX = { box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null }
const product = (sku: string, supplier: number | null, packaging: number | null, category: string | null, size: Row = NO_BOX): Row => ({
  sku, supplier_cost: supplier, packaging_cost: packaging, freight_category: category, box_varies: false, ships_inside: sku === "Cervi-002", ...size,
})

beforeEach(() => {
  payments = []
  snapshots = []
  ordered = "2026-12-22"
  settings = { id: true, lead_days: 41, packaging_days: 25, freight_days: 0, default_forwarder: "Antara", manual_balance_on: null }
  products = [
    product("Cervi-001", 200000, 30000, "Umum", { box_pieces: 10, box_length_cm: 50, box_width_cm: 40, box_height_cm: 40 }),
    product("Cozy-001", null, null, "Umum", { box_pieces: 20, box_length_cm: 60, box_width_cm: 40, box_height_cm: 50 }),
    product("Bagged", null, 1_000, null),
    product("Cervi-002", null, null, null),
  ]
  batches = [{ id: "b1", shipping_mode: "sea" }]
  batchItems = [{ batch_id: "b1", sku: "Cervi-001", quantity: 90 }]
  rates = [
    { forwarder: "Antara", category: "Umum", rate_per_m3: 3_500_000 },
    { forwarder: "Natindo", category: "Umum", rate_per_m3: 4_000_000 },
  ]
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("a new shipment", () => {
  it("gets a supplier, a packaging and a freight estimate", async () => {
    await create()

    expect(one("supplier")).toMatchObject({
      batch_id: "b1", invoice: null, amount: 18_000_000, due_on: "2026-12-22", paid_on: "2026-12-22",
      in_balance_at: null, expense_ref: null, is_estimate: true,
    })
    expect(one("packaging")).toMatchObject({
      batch_id: "b1", amount: 2_700_000, due_on: "2027-01-16", paid_on: null, in_balance_at: null, is_estimate: true,
      forwarder: null, expected_amount: null, is_disputed: false, boxes: null,
    })
    expect(one("freight")).toMatchObject({
      batch_id: "b1", amount: 2_520_000, due_on: "2027-02-01", paid_on: null, in_balance_at: null, is_estimate: true,
      forwarder: "Antara", expected_amount: 2_520_000, is_disputed: false, boxes: null,
    })
  })

  // Supabase refuses a list of rows that do not all name the same columns.
  it("sends its bills with the same columns", async () => {
    await create()

    const columns = payments.map((payment) => Object.keys(payment).sort().join())
    expect(new Set(columns).size).toBe(1)
  })

  it("follows the two day counts and the default forwarder", async () => {
    Object.assign(settings, { packaging_days: 60, freight_days: 5, default_forwarder: "Natindo" })
    await create()

    // Packaging is never later than landing.
    expect(one("packaging").due_on).toBe("2027-02-01")
    expect(one("freight")).toMatchObject({ due_on: "2027-02-06", forwarder: "Natindo", amount: 9 * 320_000 })
  })

  it("carries pillow cases inside the pillow boxes, as an estimate", async () => {
    await create([...cervi(90), { sku: "Cervi-002", quantity: 20 }])

    // Their packaging and supplier cost are not known.
    expect(payments.map((payment) => payment.kind)).toEqual(["freight"])
    expect(one("freight")).toMatchObject({ amount: 2_520_000, is_estimate: true })
  })

  it("by air gets no freight estimate: the rates are for sea", async () => {
    await create(cervi(90), "2026-12-22", client(), "air")

    expect(payments.map((payment) => [payment.kind, payment.amount])).toEqual([["supplier", 18_000_000], ["packaging", 2_700_000]])
  })

  it("is not billed twice when synced again", async () => {
    await create()
    await create()

    expect(payments).toHaveLength(3)
  })

  it.each(["supplier", "packaging", "freight"])("adds only the bills it lacks beside its %s bill", async (kind) => {
    payments.push(row({ kind, invoice: "INV1", is_estimate: false }))
    await create()

    expect(payments.map((payment) => payment.kind).sort()).toEqual(["freight", "packaging", "supplier"])
    expect(one(kind).amount).toBe(1_000_000)
  })

  it.each([
    ["2026-12-12", "2026-12-13", NOW.toISOString()],
    ["2026-12-13", "2026-12-13", null],
    ["2026-12-14", "2026-12-13", null],
  ])("ordered on %s with a balance of %s has in_balance_at %s", async (ordered, balanceOn, inBalanceAt) => {
    settings.manual_balance_on = balanceOn
    await create(cervi(90), ordered)

    expect(one("supplier").in_balance_at).toBe(inBalanceAt)
    expect([one("packaging").in_balance_at, one("freight").in_balance_at]).toEqual([null, null])
  })

  it("expects a late shipment a week from today", async () => {
    await create(cervi(90), "2026-10-01")

    expect(one("freight").due_on).toBe("2026-12-29")
    expect(one("packaging").due_on).toBe("2026-10-26")
  })

  it("creates nothing for a SKU without costs, or without a plan row", async () => {
    await expect(create([{ sku: "Cervi-002", quantity: 10 }])).resolves.toBeUndefined()
    await expect(create([{ sku: "Unknown", quantity: 10 }])).resolves.toBeUndefined()

    expect(payments).toEqual([])
  })

  it.each([
    ["Cozy-001", "freight", 2 * 420_000],
    ["Bagged", "packaging", 40_000],
  ])("of %s gets the one bill that is known", async (sku, kind, amount) => {
    await create([{ sku, quantity: 40 }])

    expect(payments).toHaveLength(1)
    expect(one(kind).amount).toBe(amount)
  })

  it("leaves out a bill when any item lacks its cost, rather than bill part of it", async () => {
    await create([...cervi(10), { sku: "Cozy-001", quantity: 1 }])

    expect(payments).toHaveLength(1)
    // One box of each.
    expect(one("freight").amount).toBe(280_000 + 420_000)
  })

  it("still gets the other two when the forwarder has no rate", async () => {
    settings.default_forwarder = "Nobody"
    await create()

    expect(payments.map((payment) => payment.kind)).toEqual(["supplier", "packaging"])
  })

  it("gets no bill for a part that costs nothing", async () => {
    products[0].packaging_cost = 0
    await create()

    expect(payments.map((payment) => payment.kind)).toEqual(["supplier", "freight"])
  })

  it("logs a failed write and does not throw", async () => {
    await expect(create(cervi(90), "2026-12-22", client({ restock_payments: "boom" }))).resolves.toBeUndefined()

    expect(console.error).toHaveBeenCalled()
  })
})

describe("an edited shipment", () => {
  it("recalculates all three estimates", async () => {
    await create()
    await edit()

    expect(one("supplier").amount).toBe(16_000_000)
    expect(one("packaging").amount).toBe(2_400_000)
    expect(one("freight")).toMatchObject({ amount: 2_240_000, expected_amount: 2_240_000 })
  })

  it("keeps the forwarder of its freight", async () => {
    await create()
    one("freight").forwarder = "Natindo"
    await edit()
    expect(one("freight")).toMatchObject({ forwarder: "Natindo", amount: 8 * 320_000 })

  })

  it("changes only the due date of an estimate with packed boxes when the goods stay: it belongs to the price of its day", async () => {
    await create()
    const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    Object.assign(one("freight"), { boxes, amount: 2_800_000, expected_amount: 2_800_000 })
    const before = { ...one("freight") }
    rates[0].rate_per_m3 = 9_000_000
    await edit(cervi(90), "2026-12-20")
    expect(one("freight")).toEqual({ ...before, due_on: "2027-01-30" })
  })

  it("clears boxes typed for other quantities and goes back to the usual box", async () => {
    await create()
    const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    one("freight").boxes = boxes
    // The same pieces in two lines are still the same.
    await edit([...cervi(82), ...cervi(8)])
    expect(one("freight").boxes).toEqual(boxes)

    await edit(cervi(80))
    // Empty rather than null: the page then asks for them again.
    expect(one("freight")).toMatchObject({ boxes: [], amount: 2_240_000, expected_amount: 2_240_000 })

    one("freight").boxes = boxes
    await edit([...cervi(90), { sku: "Cervi-002", quantity: 5 }])
    expect(one("freight").boxes).toEqual([])
  })

  it.each([{}, { is_estimate: false }])("with %j keeps its boxes and amounts when the old quantities could not be read", async (values) => {
    const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    for (const kept of [boxes, null]) {
      payments = [row({ ...values, boxes: kept })]
      await edit(cervi(90), "2026-12-22", "sea", null)
      expect(payments).toEqual([row({ ...values, boxes: kept })])
    }
  })

  describe("whose freight bill has come", () => {
    const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]

    it.each([{ is_estimate: false }, { is_estimate: false, is_disputed: true }, { is_estimate: true, is_disputed: true }])(
      "with %j keeps the billed amount and gets the new calculation", async (values) => {
        payments.push(row({ ...values, boxes }))
        await edit(cervi(80), "2026-12-20")
        expect(payments).toEqual([row({ ...values, boxes: [], expected_amount: 2_240_000 })])
      },
    )

    it("gets a calculation it never had, also when the goods stay as they were", async () => {
      payments.push(row({ is_estimate: false, forwarder: null, expected_amount: null }))
      await edit(cervi(90), "2026-12-20")
      expect(payments).toEqual([row({ is_estimate: false, expected_amount: 2_520_000 })])
    })

    it("keeps its old price when the goods stay as they were", async () => {
      payments.push(row({ is_estimate: false }))
      await edit(cervi(90), "2026-12-20")
      expect(payments).toEqual([row({ is_estimate: false })])
    })

    it("is not compared with a calculation for other goods when the new one is not known", async () => {
      payments.push(row({ is_estimate: false }))
      await edit([{ sku: "Bagged", quantity: 10 }])
      expect(payments).toEqual([row({ is_estimate: false, expected_amount: null })])
    })

    it("keeps the higher amount reserved while it is disputed, also when the new calculation is not known", async () => {
      const disputed = row({ is_estimate: false, is_disputed: true, expected_amount: 4_000_000 })
      payments.push({ ...disputed })
      await edit([{ sku: "Bagged", quantity: 10 }])
      await edit(cervi(80), "2026-12-22", "air")
      expect(payments).toEqual([disputed])
    })

    it("is left alone once paid", async () => {
      const paid = row({ is_estimate: false, paid_on: "2026-12-21", boxes })
      payments.push({ ...paid })
      await edit()
      expect(payments).toEqual([paid])
    })
  })

  it("keeps a due date typed on an estimate until the order date changes", async () => {
    await create()
    // What savePayment writes when the paid date of the supplier payment is cleared.
    Object.assign(one("supplier"), { paid_on: null, due_on: "2027-01-03" })
    one("packaging").due_on = "2027-01-20"
    one("freight").due_on = "2027-02-15"
    const dates = () => ["supplier", "packaging", "freight"].map((kind) => [one(kind).due_on, one(kind).paid_on])
    const typed = [["2027-01-03", null], ["2027-01-20", null], ["2027-02-15", null]]

    await edit(cervi(90))
    expect(dates()).toEqual(typed)
    await edit(cervi(80))
    expect(dates()).toEqual(typed)
    expect([one("supplier").amount, one("packaging").amount, one("freight").amount]).toEqual([16_000_000, 2_400_000, 2_240_000])
    // Whether the order date changed is not known.
    await edit(cervi(80), "2026-12-22", "sea", null)
    expect(dates()).toEqual(typed)

    await edit(cervi(80), "2026-12-20")
    // Not paid is still not paid.
    expect(dates()).toEqual([["2026-12-20", null], ["2027-01-14", null], ["2027-01-30", null]])
  })

  it("moves the dates with the order date", async () => {
    await create()
    await edit(cervi(90), "2026-12-20")

    expect(one("supplier")).toMatchObject({ due_on: "2026-12-20", paid_on: "2026-12-20" })
    expect(one("packaging")).toMatchObject({ due_on: "2027-01-14", paid_on: null })
    expect(one("freight")).toMatchObject({ due_on: "2027-01-30", paid_on: null })
  })

  it("never creates a bill: old shipments were paid for long ago", async () => {
    payments.push(row({ invoice: "INV1", is_estimate: false }))
    await edit()

    expect(payments).toHaveLength(1)
    expect(payments[0].amount).toBe(1_000_000)
  })

  it("keeps a supplier amount the owner typed", async () => {
    await create()
    Object.assign(one("supplier"), { amount: 17_000_000, is_estimate: false })
    await edit(cervi(80), "2026-12-20")

    expect(one("supplier")).toMatchObject({ amount: 17_000_000, paid_on: "2026-12-22" })
    expect(one("packaging").amount).toBe(2_400_000)
    expect(one("freight").amount).toBe(2_240_000)
  })

  it.each([
    ["packaging", "freight", 2_240_000, {}],
    ["freight", "packaging", 2_400_000, { expected_amount: 2_240_000 }],
  ])("keeps a %s amount the owner typed", async (typed, other, amount, calculated) => {
    await create()
    Object.assign(one(typed), { amount: 3_000_000, is_estimate: false })
    const before = { ...one(typed) }
    await edit(cervi(80), "2026-12-20")

    expect(one(typed)).toEqual({ ...before, ...calculated })
    expect(one(other).amount).toBe(amount)
  })

  it("keeps an estimate the balance already shows while its date stays", async () => {
    await create()
    one("supplier").in_balance_at = "2026-12-22T01:00:00Z"
    await edit()

    expect(one("supplier")).toMatchObject({ amount: 18_000_000, in_balance_at: "2026-12-22T01:00:00Z" })
  })

  it("takes a backdated payment out of the balance again once its date is corrected", async () => {
    settings.manual_balance_on = "2026-12-20"
    await create(cervi(90), "2026-11-23")
    expect(one("supplier").in_balance_at).toBe(NOW.toISOString())
    // Whether it is still that expense is for the next reading to say.
    Object.assign(one("supplier"), { expense_ref: "z1" })
    await edit(cervi(90), "2026-12-22")

    expect(one("supplier")).toMatchObject({
      amount: 18_000_000, due_on: "2026-12-22", paid_on: "2026-12-22", in_balance_at: null, expense_ref: "z1", is_estimate: true,
    })
  })

  it("gives finance's expense back when the corrected order also has another amount", async () => {
    await create()
    Object.assign(one("supplier"), { expense_ref: "z1", pocket_tick: true })
    await edit(cervi(80), "2026-12-21")

    expect(one("supplier")).toMatchObject({ amount: 16_000_000, paid_on: "2026-12-21", expense_ref: null, pocket_tick: true })
  })

  it.each([{ expense_ref: "2026-12-22|Inventory" }, { pocket_tick: true }])("keeps the amount of an estimate finance shows: %j", async (mark) => {
    await create()
    Object.assign(one("supplier"), mark)
    await edit()

    expect(one("supplier")).toMatchObject({ amount: 18_000_000, ...mark })
  })

  it("leaves a payment in the balance when the corrected date is before it too", async () => {
    settings.manual_balance_on = "2026-12-20"
    await create(cervi(90), "2026-11-23")
    await edit(cervi(80), "2026-12-19")

    expect(one("supplier")).toMatchObject({ amount: 16_000_000, paid_on: "2026-12-19", in_balance_at: NOW.toISOString() })
  })

  it("keeps the tick of a confirmed amount when the date is corrected", async () => {
    settings.manual_balance_on = "2026-12-20"
    await create(cervi(90), "2026-12-21")
    // Once he confirmed the amount: a tick alone leaves it an estimate, and the new date decides again.
    Object.assign(one("supplier"), { in_balance_at: "2026-12-22T01:00:00Z", is_estimate: false })
    await edit(cervi(90), "2026-12-22")

    expect(one("supplier")).toMatchObject({ paid_on: "2026-12-21", in_balance_at: "2026-12-22T01:00:00Z" })
  })

  it("asks again after a tick by hand on an estimate whose date is corrected to after the balance", async () => {
    settings.manual_balance_on = "2026-12-20"
    await create(cervi(90), "2026-12-21")
    one("supplier").in_balance_at = "2026-12-22T01:00:00Z"
    await edit(cervi(90), "2026-12-22")
    expect(one("supplier")).toMatchObject({ paid_on: "2026-12-22", in_balance_at: null, is_estimate: true })
  })

  it.each(["packaging", "freight"])("keeps a paid %s estimate in the balance when the order date is corrected", async (kind) => {
    await create()
    const { amount } = one(kind)
    Object.assign(one(kind), { paid_on: "2026-12-21", in_balance_at: "2026-12-22T01:00:00Z" })
    await edit(cervi(80), "2026-12-20")

    expect(one(kind)).toMatchObject({ amount, in_balance_at: "2026-12-22T01:00:00Z" })
  })

  it.each(["packaging", "freight"])("keeps a paid %s estimate", async (kind) => {
    await create()
    one(kind).paid_on = "2026-12-22"
    const before = { ...one(kind) }
    await edit(cervi(80), "2026-12-20")

    expect(one(kind)).toEqual(before)
  })

  it.each([
    ["2026-12-09", NOW.toISOString()],
    ["2026-12-10", null],
    ["2026-12-20", null],
  ])("moved to %s, with a balance of 10 December, has in_balance_at %s", async (ordered, inBalanceAt) => {
    settings.manual_balance_on = "2026-12-10"
    await create()
    await edit(cervi(90), ordered)

    expect(one("supplier")).toMatchObject({ paid_on: ordered, in_balance_at: inBalanceAt })
    expect([one("packaging").in_balance_at, one("freight").in_balance_at]).toEqual([null, null])
  })

  it("leaves a tick taken off by hand when the order date stays", async () => {
    await create(cervi(90), "2026-12-09")
    settings.manual_balance_on = "2026-12-10"
    await edit(cervi(80), "2026-12-09")

    expect(one("supplier")).toMatchObject({ amount: 16_000_000, in_balance_at: null })
  })

  it("never touches other bills", async () => {
    payments.push(row({ kind: "other", amount: 500_000, note: "Samples" }))
    await edit(cervi(80), "2026-12-20")

    expect(payments).toEqual([row({ kind: "other", amount: 500_000, note: "Samples" })])
  })

  it.each(["supplier", "packaging", "freight"])("changes no %s bill when there are two, which one estimate would double", async (kind) => {
    payments.push(row({ id: "p1", kind }), row({ id: "p2", kind }))
    await edit()

    expect(payments.map((payment) => payment.amount)).toEqual([1_000_000, 1_000_000])
    expect(console.error).toHaveBeenCalled()
  })

  it("keeps the old amounts, but moves the dates, when a cost is missing", async () => {
    await create()
    await edit([{ sku: "Cervi-002", quantity: 10 }], "2026-12-20")

    expect(one("supplier")).toMatchObject({ amount: 18_000_000, due_on: "2026-12-20" })
    expect(one("packaging")).toMatchObject({ amount: 2_700_000, due_on: "2027-01-14" })
    // What was calculated belongs to other goods.
    expect(one("freight")).toMatchObject({ amount: 2_520_000, expected_amount: null, due_on: "2027-01-30" })
    expect(console.error).toHaveBeenCalledTimes(3)
  })

  it("recalculates the part that is known when the others are not", async () => {
    await create()
    await edit([...cervi(90), { sku: "Cozy-001", quantity: 40 }])

    expect([one("supplier").amount, one("packaging").amount]).toEqual([18_000_000, 2_700_000])
    expect(one("freight").amount).toBe(2_520_000 + 840_000)
  })
})

describe("an order that grew after its bill was paid", () => {
  const grown = (items = cervi(180), before: Goods | null = BEFORE) => edit(items, "2026-12-22", "sea", before)
  const rest = (what: string, amount: number, values: Row = {}): Row => ({
    id: expect.any(String), batch_id: "b1", kind: "other", invoice: null, amount, due_on: "2026-12-22", paid_on: null, in_balance_at: null,
    expense_ref: null, is_estimate: true, note: `Rest of the ${what} for CerviCloud Pillow 180, ordered Dec 22`, forwarder: null,
    expected_amount: null, is_disputed: false, boxes: null, ...values,
  })
  const SUPPLIER = "Added under Bills, because this order grew: the rest of the supplier bill, Rp 18.0M."

  it.each([
    { in_balance_at: "2026-12-22T01:00:00Z" }, { expense_ref: "2026-12-22|Inventory" }, { pocket_tick: true },
    // He paid more than the list price: only the growth is added, not the gap.
    { is_estimate: false, amount: 20_000_000 },
  ])("gets what the new pieces cost as a bill of its own, with %j", async (mark) => {
    await create()
    Object.assign(one("supplier"), mark)
    const paid = { ...one("supplier") }
    expect(await grown()).toBe(SUPPLIER)
    // The growth has its own bill from here on, so this amount is settled.
    expect(one("supplier")).toEqual({ ...paid, is_estimate: false })
    expect(one("other")).toEqual(rest("supplier bill", 18_000_000))
    // The other two still follow the shipment.
    expect([one("packaging").amount, one("freight").amount]).toEqual([5_400_000, 5_040_000])
  })

  it("adds nothing while the bill still follows the shipment", async () => {
    await create()
    expect(await grown()).toBeUndefined()
    expect(of("other")).toEqual([])
    expect(one("supplier").amount).toBe(36_000_000)
  })

  it("does the same for packaging and freight, due with the old bill", async () => {
    await create()
    Object.assign(one("packaging"), { paid_on: "2026-12-22" })
    Object.assign(one("freight"), { is_estimate: false, amount: 2_600_000 })
    expect(await grown()).toBe(
      "Added under Bills, because this order grew: the rest of the local packaging, Rp 2.7M, and the rest of the freight, Rp 2.5M.",
    )
    expect(of("other")).toEqual([
      rest("local packaging", 2_700_000, { due_on: "2027-01-16" }), rest("freight", 2_520_000, { due_on: "2027-02-01" }),
    ])
    expect(one("freight")).toMatchObject({ amount: 2_600_000, is_estimate: false })
  })

  const sized = (quantity: number): Goods => ({ items: cervi(quantity), shippingMode: "sea" })
  const FOUND = { expense_ref: "2026-12-22|Inventory" }
  /** What the plan still takes off the balance: the supplier payment once it is not shown, and its rests. */
  const owed = () => payments
    .filter(({ kind, in_balance_at, expense_ref }) => (kind === "supplier" && in_balance_at === null && expense_ref === null) || kind === "other")
    .reduce((sum, { amount }) => sum + Number(amount), 0)

  describe("keeps the old supplier amount once the growth has its own bill", () => {
    it("with finance's balance, when only the date is corrected", async () => {
      await create()
      Object.assign(one("supplier"), FOUND)
      await grown()
      expect(await edit(cervi(180), "2026-12-21", "sea", sized(180))).toBeUndefined()
      expect(one("supplier")).toMatchObject({ amount: 18_000_000, due_on: "2026-12-21", paid_on: "2026-12-21", ...FOUND })
      expect(of("other")).toHaveLength(1)
      expect(owed()).toBe(18_000_000)
    })

    it("with a typed balance, when the date is corrected to the balance day: then that does not show it", async () => {
      settings.manual_balance_on = "2026-12-22"
      await create(cervi(90), "2026-12-21")
      expect(one("supplier").in_balance_at).not.toBeNull()
      await edit(cervi(180), "2026-12-21")
      expect(owed()).toBe(18_000_000)
      await edit(cervi(180), "2026-12-22", "sea", sized(180))
      expect(one("supplier")).toMatchObject({ amount: 18_000_000, paid_on: "2026-12-22", in_balance_at: null })
      expect(owed()).toBe(36_000_000)
    })

    it("never takes it for shown because of a date alone", async () => {
      await create()
      Object.assign(one("supplier"), FOUND)
      await grown()
      settings.manual_balance_on = "2026-12-22"
      await edit(cervi(180), "2026-12-20", "sea", sized(180))
      expect(one("supplier")).toMatchObject({ paid_on: "2026-12-20", in_balance_at: null })
    })

    it.each(["2026-12-22", "2026-12-21"])("after its mark was taken off, when the notes or the date change: ordered %s", async (orderDate) => {
      for (const mark of [FOUND, { in_balance_at: "2026-12-22T01:00:00Z" }]) {
        payments = []
        await create()
        Object.assign(one("supplier"), mark)
        await grown()
        Object.assign(one("supplier"), { expense_ref: null, in_balance_at: null })
        expect(await edit(cervi(180), orderDate, "sea", sized(180))).toBeUndefined()
        expect(one("supplier").amount).toBe(18_000_000)
        expect(owed()).toBe(36_000_000)
      }
    })

    it("and adds only what a later edit adds, with or without the mark", async () => {
      await create()
      Object.assign(one("supplier"), FOUND)
      await grown()
      one("supplier").expense_ref = null
      expect(await edit(cervi(190), "2026-12-21", "sea", sized(180))).toContain("Rp 2.0M")
      expect(one("supplier").amount).toBe(18_000_000)
      expect(owed()).toBe(18_000_000 + 18_000_000 + 2_000_000)
    })

    it("also when settling it failed, by the note of the other bill", async () => {
      await create()
      Object.assign(one("supplier"), FOUND)
      await grown()
      Object.assign(one("supplier"), { is_estimate: true, expense_ref: null })
      await edit(cervi(180), "2026-12-21", "sea", sized(180))
      expect(one("supplier").amount).toBe(18_000_000)
    })

    it("leaves a paid date of its own alone", async () => {
      await create()
      Object.assign(one("supplier"), FOUND)
      await grown()
      one("supplier").paid_on = "2026-12-20"
      await edit(cervi(180), "2026-12-21", "sea", sized(180))
      expect(one("supplier").paid_on).toBe("2026-12-20")
    })
  })

  it("never changes an amount that a balance showed because of a date or a price alone", async () => {
    await create()
    Object.assign(one("supplier"), FOUND)
    products[0].supplier_cost = 230_000
    await edit(cervi(90), "2026-12-21")
    expect(one("supplier")).toMatchObject({ amount: 18_000_000, paid_on: "2026-12-21", ...FOUND })
  })

  it("does not take too little off when the growth could not be saved and nobody added it", async () => {
    await create()
    Object.assign(one("supplier"), FOUND)
    await syncBatchPayments(noInsert(), { id: "b1", orderDate: "2026-12-22", items: cervi(180), shippingMode: "sea", isNew: false, before: { ...BEFORE, orderDate: "2026-12-22" } }, NOW)
    expect(one("supplier")).toMatchObject({ amount: 18_000_000, is_estimate: true })
    await edit(cervi(180), "2026-12-21", "sea", sized(180))
    expect(one("supplier")).toMatchObject({ amount: 18_000_000, ...FOUND })
    // Once no balance shows it, it is for the whole order again.
    one("supplier").expense_ref = null
    await edit(cervi(180), "2026-12-21", "sea", sized(180))
    expect(owed()).toBe(36_000_000)
  })

  it("counts the growth once when a cost that was missing is filled in later", async () => {
    const withCases = (pillows: number) => [...cervi(pillows), { sku: "Cervi-002", quantity: 20 }]
    payments = [
      row({ id: "goods", kind: "supplier", amount: 20_000_000, is_estimate: true, paid_on: "2026-12-22", ...FOUND, forwarder: null, expected_amount: null }),
      row({ id: "pack", kind: "packaging", amount: 2_700_000, forwarder: null, expected_amount: null }),
    ]
    await grown(withCases(180), { items: withCases(90), shippingMode: "sea" })
    Object.assign(products[3], { supplier_cost: 10_000, packaging_cost: 1_000 })
    one("supplier").expense_ref = null
    expect(await edit(withCases(180), "2026-12-21", "sea", { items: withCases(180), shippingMode: "sea" })).toBeUndefined()
    expect(one("supplier").amount).toBe(20_000_000)
    expect(one("other").amount).toBe(18_000_000)
    expect(one("packaging").amount).toBe(5_400_000 + 20_000)
  })

  it.each([
    // Billed for 90 pieces, and not disputed.
    [{ is_estimate: false, amount: 2_600_000 }, 2_520_000],
    [{ is_estimate: false, amount: 2_600_000, expected_amount: null }, null],
  ])("keeps the calculation of the billed goods beside a freight bill, with %j", async (values, expected) => {
    await create()
    Object.assign(one("freight"), values)
    await grown()
    expect(one("freight")).toMatchObject({ amount: 2_600_000, expected_amount: expected })
    await edit(cervi(180), "2026-12-22", "sea", sized(180))
    await edit(cervi(170), "2026-12-22", "sea", sized(180))
    expect(one("freight")).toMatchObject({ amount: 2_600_000, expected_amount: expected })
    expect(of("other")).toMatchObject([{ amount: 2_520_000 }])
  })

  it("adds the growth to an open estimate that cannot be worked out again, because an old product has no cost", async () => {
    // The pillow case has no cost, the new pillows do.
    const withCases = (pillows: number) => [...cervi(pillows), { sku: "Cervi-002", quantity: 20 }]
    payments = [
      row({ id: "goods", kind: "supplier", amount: 20_000_000, due_on: "2026-12-22", is_estimate: false, paid_on: "2026-12-22", forwarder: null, expected_amount: null }),
      row({ id: "pack", kind: "packaging", amount: 2_700_000, due_on: "2027-01-16", forwarder: null, expected_amount: null }),
    ]
    expect(await grown(withCases(180), { items: withCases(90), shippingMode: "sea" })).toBe(
      "Added under Bills, because this order grew: the rest of the supplier bill, Rp 18.0M.",
    )
    // Still an estimate: the page goes on saying which cost is missing.
    expect(one("packaging")).toMatchObject({ amount: 5_400_000, is_estimate: true, due_on: "2027-01-16" })
    // Nothing for the same or a smaller order.
    expect(await grown(withCases(180), { items: withCases(180), shippingMode: "sea" })).toBeUndefined()
    expect(await grown(withCases(80), { items: withCases(180), shippingMode: "sea" })).toBeUndefined()
    expect(one("packaging").amount).toBe(5_400_000)
    expect(of("other")).toHaveLength(1)
  })

  it("adds only its own growth the second time, and nothing for a smaller order", async () => {
    await create()
    one("supplier").is_estimate = false
    await grown()
    expect(await grown(cervi(190), { items: cervi(180), shippingMode: "sea" })).toContain("Rp 2.0M")
    expect(of("other").map(({ amount }) => amount)).toEqual([18_000_000, 2_000_000])
    expect(await grown(cervi(80), { items: cervi(190), shippingMode: "sea" })).toBeUndefined()
    expect(of("other")).toHaveLength(2)
  })

  it("is due today when the day of the old bill has passed", async () => {
    await create()
    Object.assign(one("supplier"), { is_estimate: false, due_on: "2026-12-01" })
    await grown()
    expect(one("other").due_on).toBe("2026-12-22")
  })

  it("keeps the amount a balance shows, also when the order date is corrected in the same edit", async () => {
    settings.manual_balance_on = "2026-12-20"
    await create(cervi(90), "2026-12-19")
    expect(one("supplier").in_balance_at).not.toBeNull()
    await edit(cervi(180), "2026-12-18")
    expect(one("supplier")).toMatchObject({ amount: 18_000_000, paid_on: "2026-12-18", in_balance_at: NOW.toISOString() })
    expect(one("other")).toMatchObject({ amount: 18_000_000, note: "Rest of the supplier bill for CerviCloud Pillow 180, ordered Dec 18" })
  })

  it("does not count the growth twice beside a disputed freight bill, which keeps the calculation of its own goods", async () => {
    await create()
    Object.assign(one("freight"), { is_estimate: false, is_disputed: true, amount: 2_600_000 })
    await grown()
    expect(one("freight")).toMatchObject({ amount: 2_600_000, expected_amount: 2_520_000 })
    expect(one("other").amount).toBe(2_520_000)
  })

  it("also when the shipment has two bills of a kind, or the bill was changed meanwhile", async () => {
    await create()
    payments.push({ ...one("supplier"), id: "p9" })
    expect(await grown()).toBe(SUPPLIER)

    payments = []
    await create()
    const db = client()
    let done = false
    const racing = { from(table: string) {
      const query = db.from(table) as unknown as { update: (values: Row) => unknown }
      const update = query.update.bind(query)
      query.update = (values) => {
        if (!done) Object.assign(one("supplier"), { is_estimate: false })
        done = true
        return update(values)
      }
      return query
    } } as unknown as SupabaseClient
    expect(await syncBatchPayments(racing, { id: "b1", orderDate: "2026-12-22", items: cervi(180), shippingMode: "sea", isNew: false, before: { ...BEFORE, orderDate: "2026-12-22" } }, NOW)).toBe(SUPPLIER)
    expect(one("supplier").amount).toBe(18_000_000)
  })

  describe("without a supplier payment on record", () => {
    beforeEach(async () => {
      await create()
      payments = payments.filter(({ kind }) => kind !== "supplier")
    })

    it("adds the growth of an order that the page takes as paid", async () => {
      settings.manual_balance_on = "2026-12-23"
      settings.manual_balance = -5
      expect(await grown()).toBe(SUPPLIER)
    })

    it.each<[string, () => void]>([
      ["a typed balance", () => Object.assign(settings, { manual_balance_on: "2026-12-20", manual_balance: 5 })],
      ["finance's", () => snapshots.push({ id: 1, read_at: "2026-12-22T00:00:00Z", balance: 5, expenses_through: "2026-12-22" })],
    ])("adds nothing while the page asks for the whole payment, with %s", async (_, balance) => {
      balance()
      expect(await grown()).toBeUndefined()
      expect(of("other")).toEqual([])
    })
  })

  it("says what it does not know instead of a guess", async () => {
    await create()
    Object.assign(one("supplier"), { is_estimate: false })
    Object.assign(one("packaging"), { paid_on: "2026-12-22" })
    const ask = 'Check the order, and add what is still to pay under Bills with "Add a bill".'
    expect(await grown(cervi(180), null)).toBe(
      `The plan may miss part of the supplier bill and the local packaging: what this order held before could not be read. ${ask}`,
    )
    expect(await grown([...cervi(90), { sku: "Cervi-002", quantity: 5 }])).toBe(
      `The plan may miss part of the supplier bill and the local packaging: CerviCloud Case has no supplier cost. CerviCloud Case has no packaging cost. ${ask}`,
    )
    expect(of("other")).toEqual([])
  })

  it("says so when the rest could not be added, with its amount, and when anything else failed", async () => {
    await create()
    one("supplier").is_estimate = false
    const shipment = { id: "b1", orderDate: "2026-12-22", items: cervi(180), shippingMode: "sea" as const, isNew: false as const, before: { ...BEFORE, orderDate: "2026-12-22" } }
    expect(await syncBatchPayments(noInsert(), shipment, NOW)).toBe(
      'The rest of the supplier bill, Rp 18.0M, could not be added. Add it under Bills with "Add a bill".',
    )
    expect(await syncBatchPayments(client({ restock_payments: "boom" }), shipment, NOW)).toBe(
      'The shipment was saved, but its bills were not all brought up to date. Compare them with the order under Bills, and add what is missing with "Add a bill".',
    )
  })
})

describe("a shipment changed from sea to air", () => {
  // The money stays set aside; the page says the amount is not calculated: see `notUpdated`.
  it("keeps its old freight, but no longer as what the forwarder should ask", async () => {
    await create()
    await edit(cervi(80), "2026-12-22", "air")

    expect(one("freight")).toMatchObject({ amount: 2_520_000, expected_amount: null, is_estimate: true, paid_on: null })
    expect([one("supplier").amount, one("packaging").amount]).toEqual([16_000_000, 2_400_000])
  })

  it("is calculated again when changed back", async () => {
    await create()
    await edit(cervi(80), "2026-12-22", "air")
    await edit(cervi(80))

    expect(one("freight")).toMatchObject({ amount: 2_240_000, expected_amount: 2_240_000 })
  })

  it("no longer holds a typed bill against the sea price", async () => {
    payments.push(row({ amount: 3_000_000, is_estimate: false }))
    await edit(cervi(90), "2026-12-20", "air")

    expect(payments).toEqual([row({ amount: 3_000_000, is_estimate: false, expected_amount: null })])
  })

  it.each([{ paid_on: "2026-12-21" }, { is_disputed: true }])("leaves freight with %j alone", async (values) => {
    payments.push(row(values))
    await edit(cervi(80), "2026-12-20", "air")

    expect(payments).toEqual([row(values)])
  })
})

describe("the freight bill of a receipt", () => {
  const arrive = (values: { amount?: number | null; paidOn?: string | null } = {}) =>
    recordFreightBill(client(), { batchId: "b1", amount: null, paidOn: null, arrivedOn: "2027-01-10", ...values }, NOW)

  it("falls due on the arrival day", async () => {
    payments.push(row({}))
    await arrive()

    expect(payments).toEqual([row({ due_on: "2027-01-10" })])
  })

  it("falls due the set number of days after that", async () => {
    settings.freight_days = 7
    payments.push(row({}))
    await arrive()
    expect(payments).toEqual([row({ due_on: "2027-01-17" })])

    payments = []
    await arrive({ amount: 5 })
    expect(one("freight").due_on).toBe("2027-01-17")
  })

  it("fills in a calculation it never had, at its own forwarder, once the bill is typed", async () => {
    payments.push(row({ forwarder: "Natindo", expected_amount: null }))
    await arrive({ amount: 1_200_000 })
    expect(one("freight")).toMatchObject({ amount: 1_200_000, expected_amount: 2_880_000, forwarder: "Natindo" })

    payments = [row({ expected_amount: null })]
    batches = []
    await arrive({ amount: 1_200_000 })
    expect(one("freight")).toMatchObject({ amount: 1_200_000, expected_amount: null, is_estimate: false })
  })

  it("keeps what was calculated beside the billed amount", async () => {
    payments.push(row({}))
    await arrive({ amount: 1_200_000 })

    expect(one("freight")).toMatchObject({ amount: 1_200_000, expected_amount: 1_000_000, is_estimate: false })
  })

  it("touches neither packaging nor the supplier", async () => {
    const others = [row({ id: "p1", kind: "packaging" }), row({ id: "p2", kind: "supplier" })]
    payments.push(...others.map((other) => ({ ...other })), row({ id: "p3" }))
    await arrive({ amount: 5, paidOn: "2027-01-10" })

    expect(payments.slice(0, 2)).toEqual(others)
    expect(payments[2]).toMatchObject({ amount: 5, paid_on: "2027-01-10" })
  })

  it("takes a typed amount, also over an invoice", async () => {
    payments.push(row({ invoice: "INV1", is_estimate: false }))
    await arrive({ amount: 1_200_000 })

    expect(payments).toEqual([row({ invoice: "INV1", is_estimate: false, amount: 1_200_000, due_on: "2027-01-10" })])
  })

  it("records the payment date and leaves the due date", async () => {
    payments.push(row({}))
    await arrive({ paidOn: "2027-01-11" })

    expect(payments).toEqual([row({ paid_on: "2027-01-11" })])
  })

  it("is added with what the usual boxes give beside it", async () => {
    await arrive({ amount: 900_000 })
    expect(one("freight")).toMatchObject({ amount: 900_000, expected_amount: 2_520_000, is_estimate: false })
  })

  it("is added all the same when nothing can be calculated", async () => {
    batches = []
    await arrive({ amount: 900_000 })
    expect(one("freight")).toMatchObject({ amount: 900_000, expected_amount: null })
  })

  it("is added from a typed amount when none is open", async () => {
    await arrive({ amount: 900_000, paidOn: "2027-01-10" })

    expect(one("freight")).toMatchObject({
      batch_id: "b1", amount: 900_000, due_on: "2027-01-10", paid_on: "2027-01-10",
      in_balance_at: null, is_estimate: false, forwarder: "Antara", expected_amount: 2_520_000, is_disputed: false,
    })
  })

  it.each([
    ["2026-12-12", NOW.toISOString()],
    ["2026-12-13", null],
    ["2026-12-14", null],
  ])("paid on %s, with a balance of 13 December, has in_balance_at %s", async (paidOn, inBalanceAt) => {
    settings.manual_balance_on = "2026-12-13"
    payments.push(row({}))
    await arrive({ paidOn })

    expect(one("freight")).toMatchObject({ paid_on: paidOn, in_balance_at: inBalanceAt })

    payments = []
    await arrive({ amount: 5, paidOn })

    expect(one("freight")).toMatchObject({ paid_on: paidOn, in_balance_at: inBalanceAt })
  })

  it("is not added beside one already paid", async () => {
    const paid = row({ paid_on: "2027-01-01" })
    payments.push({ ...paid })
    await arrive({ amount: 900_000, paidOn: "2027-01-10" })

    expect(payments).toEqual([paid])
    expect(console.error).toHaveBeenCalled()
    expect(await arrive({ amount: 900_000 })).toBe(
      "The shipment arrived, but its freight is already marked paid, so the freight amount was not saved. Check it under Bills.",
    )
  })

  it("is not invented without an amount", async () => {
    expect(await arrive({ paidOn: "2027-01-10" })).toBe(
      "The shipment arrived, but the freight paid date was not saved: the plan has no freight bill for it. Type its amount under Bills.",
    )

    expect(payments).toEqual([])
    expect(console.error).toHaveBeenCalled()
  })

  it("leaves a paid bill and the other kinds alone", async () => {
    const paid = row({ id: "p1", paid_on: "2027-01-01" })
    const other = row({ id: "p2", kind: "other" })
    payments.push({ ...paid }, { ...other })
    await arrive()

    expect(payments).toEqual([paid, other])
  })

  it("changes nothing when two are open", async () => {
    payments.push(row({ id: "p1" }), row({ id: "p2" }))
    expect(await arrive({ amount: 5 })).toBe(
      "The shipment arrived, but it has more than one unpaid freight bill, so the freight amount was not saved. Type it under Bills.",
    )

    expect(payments).toEqual([row({ id: "p1" }), row({ id: "p2" })])
    expect(console.error).toHaveBeenCalled()
  })

  it("says that the amount was not saved, and does not throw", async () => {
    const receive = (values: { amount?: number; paidOn?: string }) =>
      recordFreightBill(client({ restock_payments: "boom" }), { batchId: "b1", amount: null, paidOn: null, arrivedOn: "2027-01-10", ...values }, NOW)
    expect(await receive({ amount: 5, paidOn: "2027-01-10" })).toBe("The shipment arrived, but the freight amount was not saved. Type it under Bills.")
    expect(await receive({ paidOn: "2027-01-10" })).toBe("The shipment arrived, but the freight paid date was not saved. Add it under Bills.")
    expect(await receive({})).toBe("The shipment arrived, but its freight bill was not brought up to date. Check it under Bills.")
    expect(console.error).toHaveBeenCalled()
  })

  it("says so when the bill was paid meanwhile", async () => {
    payments.push(row({}))
    const db = client()
    const racing = { from(table: string) {
      const query = db.from(table) as unknown as { update: (values: Row) => unknown }
      const update = query.update.bind(query)
      query.update = (values) => {
        payments[0].paid_on = "2027-01-09"
        return update(values)
      }
      return query
    } } as unknown as SupabaseClient
    expect(await recordFreightBill(racing, { batchId: "b1", amount: 5, paidOn: null, arrivedOn: "2027-01-10" }, NOW)).toBe(
      "The shipment arrived, but the freight amount was not saved. Type it under Bills.",
    )
  })

  it("asks for the rest when much less was paid than expected", async () => {
    payments.push(row({}))
    expect(await arrive({ amount: 900_000, paidOn: "2027-01-10" })).toBe(
      'The freight you paid is Rp 100K less than the plan expected. If the rest is still to pay, add it under Bills with "Add a bill".',
    )
    payments = [row({})]
    expect(await arrive({ amount: 960_000, paidOn: "2027-01-10" })).toBeUndefined()
  })
})

describe("namesOf", () => {
  it("says a colour once, and none where there is only one", async () => {
    const stored = [
      { sku: "Calmi-002", name: "CalmiCloud Earplug Blue", variant: "Blue" }, { sku: "Lumi-001", name: "Lumi Sleep Mask", variant: "Blue" }, { sku: "Cervi-001", name: "CerviCloud Pillow", variant: "Standard" },
    ]
    expect(await namesOf(fakeSupabase({ products: stored }) as unknown as SupabaseClient, stored.map(({ sku }) => sku))).toEqual({
      "Calmi-002": "CalmiCloud Earplug Blue", "Lumi-001": "Lumi Sleep Mask \u00b7 Blue", "Cervi-001": "CerviCloud Pillow",
    })
  })
})

describe("after a rate, box or category changes", () => {
  const recalculate = () => recalculateFreight(client())

  it("keeps the starting estimate of the Calmi shipment, whose box varies", async () => {
    const calmi = { box_pieces: 600, box_length_cm: 45, box_width_cm: 35, box_height_cm: 35, box_varies: true }
    products = [product("Calmi-001", 8_000, 2_000, "Umum", calmi), product("Calmi-002", 8_000, 2_000, "Umum", calmi)]
    batchItems = ["Calmi-001", "Calmi-002"].map((sku) => ({ batch_id: "b1", sku, quantity: 300 }))
    payments.push(row({ amount: 192_938, expected_amount: 192_938 }))
    await recalculate()
    expect(payments).toEqual([row({ amount: 192_938, expected_amount: 192_938 })])
    // Without its box the freight is not known, and the amount stays.
    products.forEach((stored) => Object.assign(stored, NO_BOX))
    await recalculate()
    expect(payments).toEqual([row({ amount: 192_938, expected_amount: null })])
  })
  const boxes = [{ skus: ["Cervi-001"], boxes: 1, lengthCm: 50, widthCm: 40, heightCm: 40 }]

  it("recalculates an unpaid estimate, amount and calculation together", async () => {
    payments.push(row({}))
    rates[0].rate_per_m3 = 4_000_000
    await recalculate()
    expect(payments).toEqual([row({ amount: 2_880_000, expected_amount: 2_880_000 })])
  })

  it("stays with the forwarder of the bill, whoever is the usual one now", async () => {
    payments.push(row({}))
    settings.default_forwarder = "Natindo"
    await recalculate()
    expect(payments).toEqual([row({ amount: 2_520_000, expected_amount: 2_520_000 })])
  })

  it("takes the usual forwarder for a bill without one, once that gives an amount", async () => {
    payments.push(row({ forwarder: null }))
    settings.default_forwarder = "Natindo"
    await recalculate()
    expect(payments).toEqual([row({ forwarder: "Natindo", amount: 2_880_000, expected_amount: 2_880_000 })])

    payments = [row({ forwarder: null })]
    settings.default_forwarder = "MTE"
    await recalculate()
    expect(payments).toEqual([row({ forwarder: null, expected_amount: null })])
  })

  it("keeps the money set aside, but no old calculation, when the price is no longer known", async () => {
    payments.push(row({ forwarder: "MTE" }))
    await recalculate()
    // The page then says that MTE has no rate for Umum.
    expect(payments).toEqual([row({ forwarder: "MTE", expected_amount: null })])
  })

  it.each([
    { is_estimate: false }, { is_disputed: true }, { paid_on: "2026-12-21" }, { paid_on: "2026-12-21", expected_amount: null }, { boxes },
    { kind: "packaging", forwarder: null, expected_amount: null }, { batch_id: null }, { batch_id: "gone" },
  ])("never touches a bill with %j", async (values) => {
    payments.push(row(values))
    await recalculate()
    expect(payments).toEqual([row(values)])
  })

  it.each([
    [{ is_estimate: false }, { expected_amount: 2_520_000 }],
    [{ is_estimate: false, is_disputed: true, forwarder: "Natindo" }, { expected_amount: 2_880_000 }],
    [{ is_estimate: false, boxes }, { expected_amount: 280_000 }],
    [{ boxes }, { expected_amount: 280_000, amount: 280_000 }],
  ])("fills in a calculation that a bill with %j never had, once, and keeps a typed amount", async (values, filled) => {
    payments.push(row({ ...values, expected_amount: null }))
    await recalculate()
    expect(payments).toEqual([row({ ...values, ...filled })])
    rates.forEach((rate) => (rate.rate_per_m3 = 9_000_000))
    await recalculate()
    expect(payments).toEqual([row({ ...values, ...filled })])
  })

  it("counts an estimate whose typed boxes were cleared as one without", async () => {
    payments.push(row({ boxes: [] }))
    await recalculate()
    expect(payments).toEqual([row({ boxes: [], amount: 2_520_000, expected_amount: 2_520_000 })])
  })

  it("changes neither of two freight bills of one shipment, which one estimate would double", async () => {
    payments.push(row({ id: "p1" }), row({ id: "p2", is_estimate: false }))
    await recalculate()
    expect(payments).toEqual([row({ id: "p1" }), row({ id: "p2", is_estimate: false })])
  })

  it("leaves an air shipment's old amount", async () => {
    batches[0].shipping_mode = "air"
    payments.push(row({}))
    await recalculate()
    expect(payments).toEqual([row({})])
  })

  it("throws when it fails, so that the save can say so", async () => {
    await expect(recalculateFreight(client({ restock_payments: "boom" }))).rejects.toThrow()
  })
})
