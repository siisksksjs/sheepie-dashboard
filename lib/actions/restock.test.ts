import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"

import { createRestock, markRestockArrived, setForwarderReceived, updateRestock } from "./restock"

type Row = Record<string, unknown>

const mocks = vi.hoisted(() => ({
  client: null as unknown,
  service: null as unknown,
  serviceDown: false,
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/notifications/trigger-sender", () => ({ triggerNotificationSender: async () => ({ success: true }) }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.client }))
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => {
    if (mocks.serviceDown) throw new Error("no service key")
    return mocks.service
  },
}))

let payments: Row[]
let rpcFails: boolean
/** As stored before an edit. */
let batchItems: Row[]
let batches: Row[]

const items = (quantity: number) => [{ sku: "Cervi-001", quantity, unit_cost: 100 }]
const order = { order_date: "2026-12-22", shipping_mode: "sea" as const }
const amounts = () => payments.map((row) => [row.kind, row.amount])

function connect({ user = { id: "u1" } as { id: string } | null, failing = {} as Record<string, string> } = {}) {
  const tables = {
    inventory_purchase_batches: batches,
    inventory_purchase_batch_items: batchItems,
    restock_payments: payments,
    restock_plan_settings: [
      { id: true, lead_days: 41, packaging_days: 25, freight_days: 0, default_forwarder: "Antara", manual_balance_on: null },
    ],
    restock_plan_products: [{
      sku: "Cervi-001", supplier_cost: 200000, packaging_cost: 30000, freight_category: "Umum",
      box_pieces: 10, box_length_cm: 50, box_width_cm: 40, box_height_cm: 40, box_varies: false, ships_inside: false,
    }],
    restock_freight_rates: [{ forwarder: "Antara", category: "Umum", rate_per_m3: 3_500_000 }],
  }
  const rpc = {
    create_inventory_purchase_restock: "b1",
    update_inventory_purchase_restock: "b1",
    process_inventory_purchase_arrival: null,
  }
  mocks.client = {
    ...fakeSupabase(tables, { rpc: rpcFails ? {} : rpc, failing }),
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  }
  mocks.service = fakeSupabase(tables, { failing })
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T03:00:00Z") })
  vi.spyOn(console, "error").mockImplementation(() => {})
  payments = []
  batchItems = [{ batch_id: "b1", sku: "Cervi-001", quantity: 90 }]
  batches = [{ id: "b1", shipping_mode: "sea", order_date: "2026-12-22" }]
  rpcFails = false
  mocks.serviceDown = false
  connect()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const create = () => createRestock({ ...order, items: items(90) })
const update = () => updateRestock({ ...order, batch_id: "b1", items: items(80) })
const arrive = (extra: { freight_amount?: number; freight_paid_on?: string } = {}) =>
  markRestockArrived({ batch_id: "b1", arrival_date: "2027-01-10", ...extra })

it("bills a new restock, then follows its edit and arrival", async () => {
  expect((await create()).success).toBe(true)
  expect(amounts()).toEqual([["supplier", 18_000_000], ["packaging", 2_700_000], ["freight", 2_520_000]])

  expect(await update()).toEqual({ success: true })
  expect(amounts()).toEqual([["supplier", 16_000_000], ["packaging", 2_400_000], ["freight", 2_240_000]])

  expect(await arrive({ freight_amount: 2_300_000, freight_paid_on: "2027-01-10" })).toEqual({ success: true })
  expect(amounts()).toEqual([["supplier", 16_000_000], ["packaging", 2_400_000], ["freight", 2_300_000]])
  expect(payments[1]).toMatchObject({ paid_on: null, is_estimate: true })
  expect(payments[2]).toMatchObject({ paid_on: "2027-01-10", is_estimate: false })
})

it("tells the bills how the restock travels", async () => {
  await createRestock({ ...order, shipping_mode: "air", items: items(90) })
  expect(amounts()).toEqual([["supplier", 18_000_000], ["packaging", 2_700_000]])

  payments.length = 0
  await create()
  await updateRestock({ ...order, shipping_mode: "air", batch_id: "b1", items: items(80) })
  expect(payments[2]).toMatchObject({ kind: "freight", amount: 2_520_000, expected_amount: null })
})

it("knows from the stored items whether an edit changed the pieces", async () => {
  await create()
  const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
  payments[2].boxes = boxes
  await updateRestock({ ...order, batch_id: "b1", notes: "Late", items: items(90) })
  expect(payments[2].boxes).toEqual(boxes)

  await update()
  expect(payments[2]).toMatchObject({ boxes: [], amount: 2_240_000 })
})

it("knows from the stored order date whether an edit moved it", async () => {
  await create()
  payments[1].due_on = "2027-01-20"
  payments[2].due_on = "2027-02-15"
  await updateRestock({ ...order, batch_id: "b1", notes: "Late", items: items(90) })
  await update()
  expect(payments.map((row) => row.due_on)).toEqual(["2026-12-22", "2027-01-20", "2027-02-15"])

  await updateRestock({ ...order, order_date: "2026-12-20", batch_id: "b1", items: items(80) })
  expect(payments.map((row) => row.due_on)).toEqual(["2026-12-20", "2027-01-14", "2027-01-30"])
})

it("moves the freight bill to the arrival day when nothing is typed", async () => {
  await create()
  await arrive()

  expect(payments[2]).toMatchObject({ amount: 2_520_000, due_on: "2027-01-10", paid_on: null })
})

it("does not bill an older restock when it is edited", async () => {
  await update()

  expect(payments).toEqual([])
})

const NOT_SYNCED =
  'The shipment was saved, but its bills were not all brought up to date. Compare them with the order under Bills, and add what is missing with "Add a bill".'
const NOT_BILLED = "The shipment arrived, but the freight amount was not saved. Type it under Bills."

it.each([
  ["the payments table fails", () => connect({ failing: { restock_payments: "boom" } })],
  ["there is no service key", () => (mocks.serviceDown = true)],
])("saves the restock all the same when %s, and says what is not in the plan", async (_, breakIt) => {
  breakIt()

  // The page lists the bills that a new one lacks.
  expect((await create()).success).toBe(true)
  expect(await update()).toEqual({ success: true, notice: NOT_SYNCED })
  expect(await arrive({ freight_amount: 5 })).toEqual({ success: true, notice: NOT_BILLED })
  expect(console.error).toHaveBeenCalled()
})

it("says that a paid order which grew has a new bill", async () => {
  await create()
  payments[0].in_balance_at = "2026-12-22T01:00:00Z"
  expect(await updateRestock({ ...order, batch_id: "b1", items: items(180) })).toEqual({
    success: true, notice: "Added under Bills, because this order grew: the rest of the supplier bill, Rp 18.0M.",
  })
  expect(amounts()).toEqual([["supplier", 18_000_000], ["packaging", 5_400_000], ["freight", 5_040_000], ["other", 18_000_000]])
  expect(payments[3]).toMatchObject({ batch_id: "b1", paid_on: null, is_estimate: true })
})

it("saves the edit, and says so, when what the order held before cannot be read", async () => {
  await create()
  payments[0].in_balance_at = "2026-12-22T01:00:00Z"
  connect({ failing: { inventory_purchase_batch_items: "boom" } })
  const { success, notice } = await updateRestock({ ...order, batch_id: "b1", items: items(180) })
  expect(success).toBe(true)
  expect(notice).toContain("what this order held before could not be read")
  expect(payments).toHaveLength(3)
})

it("writes no payment for a visitor who is not signed in", async () => {
  connect({ user: null })

  await create()
  await update()
  await arrive({ freight_amount: 5 })

  expect(payments).toEqual([])
})

it("writes no payment when the restock itself is not saved", async () => {
  rpcFails = true
  connect()

  expect((await create()).success).toBe(false)
  expect((await update()).success).toBe(false)
  expect((await arrive({ freight_amount: 5 })).success).toBe(false)
  expect(payments).toEqual([])
})

it("drops a freight amount that cannot be right, and says so", async () => {
  await create()

  expect(await arrive({ freight_amount: -5 })).toEqual({ success: true, notice: NOT_BILLED })
  expect(payments[2].amount).toBe(2_520_000)
  expect(console.error).toHaveBeenCalled()
})

it("keeps a good amount when only the paid date cannot be right, and says so", async () => {
  await create()

  expect(await arrive({ freight_amount: 2_600_000, freight_paid_on: "soon" })).toEqual({
    success: true, notice: "The shipment arrived, but the freight paid date was not saved. Add it under Bills.",
  })
  expect(payments[2]).toMatchObject({ amount: 2_600_000, paid_on: null })
})

describe("the day a shipment reached the China warehouse", () => {
  const RANGE = "Choose a date from the order date to today."
  const FAILED = "That could not be saved. Refresh the page and try again."
  const set = (received_on: unknown, batch_id: unknown = "b2") =>
    setForwarderReceived({ batch_id, received_on } as Parameters<typeof setForwarderReceived>[0])
  const stored = (id = "b2") => batches.find((batch) => batch.id === id)

  beforeEach(() => {
    batches = [
      { id: "b2", shipping_mode: "sea", order_date: "2026-12-10", arrival_date: null, restock_status: "in_transit", forwarder_received_date: null },
      { id: "b3", shipping_mode: "air", order_date: "2026-10-01", arrival_date: "2026-11-10", restock_status: "arrived", forwarder_received_date: null },
    ]
    connect()
  })

  it.each([["b2", "2026-12-10"], ["b2", "2026-12-22"], ["b3", "2026-11-10"]])("saves it for %s on %s and changes nothing else", async (id, day) => {
    const before = structuredClone(batches)

    expect(await set(day, id)).toEqual({ success: true })
    expect(batches).toEqual(before.map((batch) => (batch.id === id ? { ...batch, forwarder_received_date: day } : batch)))
    expect(payments).toEqual([])
  })

  it("goes by the day in Jakarta", async () => {
    vi.setSystemTime(new Date("2026-12-22T18:00:00Z"))
    expect(await set("2026-12-23")).toEqual({ success: true })
  })

  it("changes and clears it", async () => {
    await set("2026-12-15")
    await set("2026-12-17")
    expect(stored()?.forwarder_received_date).toBe("2026-12-17")
    expect(await set(null)).toEqual({ success: true })
    expect(stored()?.forwarder_received_date).toBeNull()
  })

  it.each<[string, unknown, string, string]>([
    ["before the order date", "2026-12-09", "b2", RANGE],
    ["after today", "2026-12-23", "b2", RANGE],
    ["no date", "soon", "b2", RANGE],
    ["left out", undefined, "b2", RANGE],
    ["after the arrival", "2026-11-11", "b3", "It cannot be after the arrival date."],
    ["for a shipment that is gone", "2026-12-15", "b9", "That shipment is gone. Refresh the page."],
    ["for no shipment", "2026-12-15", " ", "That shipment is gone. Refresh the page."],
  ])("refuses one %s", async (_, day, id, error) => {
    const before = structuredClone(batches)
    expect(await set(day, id)).toEqual({ success: false, error })
    expect(batches).toEqual(before)
  })

  it("takes the mark of a filled-in date away, so that the tracking leaves his alone", async () => {
    for (const day of ["2026-12-15", "2026-12-17", null]) {
      Object.assign(stored()!, { forwarder_received_date: "2026-12-15", china_filled_on: "2026-12-15" })
      expect(await set(day)).toEqual({ success: true })
      expect(stored()).toMatchObject({ forwarder_received_date: day, china_filled_on: null })
    }
  })

  it("can be cleared whatever the other dates are", async () => {
    Object.assign(stored()!, { order_date: "2026-12-20", forwarder_received_date: "2026-12-15" })
    expect(await set(null)).toEqual({ success: true })
  })

  it("needs a signed-in user", async () => {
    connect({ user: null })
    expect(await set("2026-12-15")).toEqual({ success: false, error: "Sign in again to continue." })
    expect(stored()?.forwarder_received_date).toBeNull()
  })

  it("answers a database error in plain words", async () => {
    connect({ failing: { inventory_purchase_batches: "column forwarder_received_date does not exist" } })
    expect(await set("2026-12-15")).toEqual({ success: false, error: FAILED })
    expect(console.error).toHaveBeenCalled()
  })

  it("answers in plain words when only the update fails", async () => {
    // Before its migration the column is missing: the shipment can still be read.
    const db = mocks.client as { from: (table: string) => Record<string, unknown> }
    const broken = fakeSupabase({ inventory_purchase_batches: batches }, { failing: { inventory_purchase_batches: "Could not find the 'forwarder_received_date' column" } })
    mocks.client = { ...db, from: (table: string) => Object.assign(db.from(table), { update: (values: Row) => broken.from(table).update(values) }) }
    const before = structuredClone(batches)
    expect(await set("2026-12-15")).toEqual({ success: false, error: FAILED })
    expect(batches).toEqual(before)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("forwarder_received_date")
  })

  it("answers in plain words when the request holds nothing", async () => {
    expect((await setForwarderReceived(undefined as never)).success).toBe(false)
  })

  it("is not needed to receive a shipment, and stays when it is edited or received", async () => {
    expect(await markRestockArrived({ batch_id: "b2", arrival_date: "2026-12-22" })).toEqual({ success: true })

    await set("2026-12-15")
    await updateRestock({ ...order, batch_id: "b2", items: items(80) })
    await markRestockArrived({ batch_id: "b2", arrival_date: "2026-12-22" })
    expect(stored()?.forwarder_received_date).toBe("2026-12-15")
  })
})
