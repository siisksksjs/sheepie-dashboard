import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"
import { billGap, reservedAmount, tickedByBalance, type Payment } from "@/lib/restock/plan-money"

import * as actions from "./restock-plan"

type Row = Record<string, unknown>

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  service: null as unknown,
  revalidatePath: vi.fn(),
  isConnected: true,
  read: vi.fn(),
  readTracking: vi.fn(),
}))
vi.mock("@/lib/forwarder-tracking/client", () => ({ readTracking: mocks.readTracking }))
vi.mock("@/lib/finance-pocket/client", () => ({
  isFinancePocketConnected: () => mocks.isConnected,
  createFinancePocketClient: () => ({ read: mocks.read }),
}))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user }, error: null }) } }),
}))
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => mocks.service }))

let tables: Record<string, Row[]>
const connect = (failing: Record<string, string> = {}) => (mocks.service = fakeSupabase(tables, { failing }))

/** The next write of this kind to the table fails; everything else works. */
function failOnce(table: string, method: "update" | "insert") {
  const db = fakeSupabase(tables) as unknown as { from: (name: string) => Record<string, (...args: unknown[]) => unknown> }
  const broken = fakeSupabase(tables, { failing: { [table]: "boom" } }) as unknown as typeof db
  let failed = false
  mocks.service = {
    from(name: string) {
      const query = db.from(name)
      if (name !== table) return query
      const run = query[method].bind(query)
      query[method] = (...args) => {
        if (failed) return run(...args)
        failed = true
        return broken.from(name)[method](...args)
      }
      return query
    },
  }
}

/** Someone else changes the bill between the read and the write of a save. */
function meanwhile(change: () => void) {
  const db = fakeSupabase(tables) as unknown as { from: (name: string) => { update: (values: Row) => unknown } }
  let changed = false
  mocks.service = {
    from(name: string) {
      const query = db.from(name)
      if (name !== "restock_payments") return query
      const run = query.update.bind(query)
      query.update = (values) => {
        if (!changed) change()
        changed = true
        return run(values)
      }
      return query
    },
  }
}

const row = (values: Row): Row => ({
  id: "p1", batch_id: "b1", kind: "freight", invoice: null, amount: 1_000, due_on: "2026-12-22",
  paid_on: null, in_balance_at: null, expense_ref: null, pocket_tick: null, is_estimate: true, note: null,
  forwarder: "Antara", expected_amount: 900, is_disputed: false, boxes: null, ...values,
})
const inBalance = { paid_on: "2026-12-20", in_balance_at: "2026-12-21T00:00:00Z", expense_ref: "z1" }

const FINANCE = {
  balance: -8_400_000, sharePercent: 40, updatedAt: "2026-12-22T02:15:30Z", incomeThrough: "2026-12-21", expensesThrough: "2026-12-22",
  isBeforeUpload: false, isBeforeSettings: false, covered: [{ from: "2026-12-01", to: "2026-12-22" }],
  nextSplitOn: "2027-01-01", nextSplitAmount: 10_000_000, cashNow: 30_000_000,
  expenses: [{ ref: "2026-12-22|Shipping Cost", date: "2026-12-22", total: 1_000 }],
}

const settingsInput = {
  sharePercent: 50, minBalance: 1_000_000, targetDays: 60, leadDays: 41, slowLeadDays: 47,
  stopDaysBefore: 7, nextTransferOn: "2027-01-04", transferEveryDays: 14,
}
const productInput = {
  sku: "Cervi-001", isPlanned: true, cartonSize: 10, minQuantity: 80, supplierCost: 1, packagingCost: null,
  category: "Umum", boxPieces: 10, boxLength: 50, boxWidth: 40, boxHeight: 40, boxVaries: false,
}
const cerviBox = { freight_category: "Umum", box_pieces: 10, box_length_cm: 50, box_width_cm: 40, box_height_cm: 40, box_varies: false, ships_inside: false }
const freightInput = { defaultForwarder: "Natindo", packagingDays: 20, freightDays: 7 }
const packedInput = { id: "p1", lines: [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }], categories: {} }
const closureInput = {
  name: "Factory", startDate: "2027-01-28", endDate: "2027-02-21", kind: "supplier_closed" as const,
  upliftPercent: 0, isConfirmed: true,
}
const paymentInput = { amount: 5_000, dueOn: "2027-01-15", paidOn: null, note: null }

beforeEach(() => {
  // 22 December in UTC, already 23 December in Jakarta.
  vi.useFakeTimers({ now: new Date("2026-12-22T20:00:00Z") })
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.revalidatePath.mockClear()
  mocks.user = { id: "u1" }
  mocks.isConnected = true
  mocks.read.mockReset().mockResolvedValue(FINANCE)
  mocks.readTracking.mockReset().mockResolvedValue({ found: { china_on: "2026-12-14" }, problem: null })
  tables = {
    restock_tracking: [],
    restock_balance_snapshots: [],
    restock_plan_settings: [{ id: true, manual_balance: null, manual_balance_on: null, default_forwarder: "Antara" }],
    restock_plan_products: [{ sku: "Cervi-001", supplier_cost: 200_000, packaging_cost: 30_000, ...cerviBox }],
    restock_closures: [],
    restock_payments: [],
    inventory_purchase_batches: [{ id: "b1", shipping_mode: "sea" }],
    inventory_purchase_batch_items: [{ batch_id: "b1", sku: "Cervi-001", quantity: 90 }],
    products: [{ sku: "Cervi-001", name: "CerviCloud Pillow", variant: null }, { sku: "Cervi-002", name: "CerviCloud Case", variant: null }],
    restock_freight_rates: [
      { id: "r1", forwarder: "Antara", category: "Umum", rate_per_m3: 3_500_000 },
      { id: "r2", forwarder: "Natindo", category: "Umum", rate_per_m3: 4_000_000 },
    ],
  }
  connect()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const calls: [string, () => Promise<{ success: boolean; error?: string }>][] = [
  ["saveManualBalance", () => actions.saveManualBalance(1)],
  ["savePlanSettings", () => actions.savePlanSettings(settingsInput)],
  ["savePlanProduct", () => actions.savePlanProduct(productInput)],
  ["saveFreightSettings", () => actions.saveFreightSettings(freightInput)],
  ["saveFreightRates", () => actions.saveFreightRates([{ forwarder: "Antara", category: "Umum", price: 4_000_000 }])],
  ["savePackedBoxes", () => actions.savePackedBoxes(packedInput)],
  ["setPaymentDisputed", () => actions.setPaymentDisputed("p1", false)],
  ["saveClosure", () => actions.saveClosure(closureInput)],
  ["deleteClosure", () => actions.deleteClosure("c1")],
  ["savePayment", () => actions.savePayment(paymentInput)],
  ["setPaymentInBalance", () => actions.setPaymentInBalance("p1", false)],
  ["setPocketTick", () => actions.setPocketTick("p1", null)],
  ["deletePayment", () => actions.deletePayment("p1")],
  ["refreshFinancePocket", () => actions.refreshFinancePocket()],
  ["saveReceipt", () => actions.saveReceipt({ batchId: "b1", receipt: "TEST1234" })],
  ["removeReceipt", () => actions.removeReceipt("TEST1234")],
  ["checkTracking", () => actions.checkTracking("b1")],
]

describe.each(calls)("%s", (_, call) => {
  it("does nothing for a visitor who is not signed in", async () => {
    mocks.user = null
    tables.restock_closures.push({ id: "c1" })
    tables.restock_payments.push(row(inBalance))
    const before = structuredClone(tables)

    expect(await call()).toEqual({ success: false, error: "Sign in again to continue." })
    expect(tables).toEqual(before)
  })

  it("answers a database failure in plain English and logs it", async () => {
    connect(Object.fromEntries(Object.keys(tables).map((table) => [table, "secret database detail"])))

    const result = await call()

    expect(result.success).toBe(false)
    expect(result.error).not.toContain("secret")
    expect(console.error).toHaveBeenCalled()
  })
})

it("exports an action for every call tested above", () => {
  expect(Object.keys(actions).sort()).toEqual(calls.map(([name]) => name).sort())
})

it("refreshes the restock page after a save", async () => {
  await actions.savePlanSettings(settingsInput)

  expect(mocks.revalidatePath).toHaveBeenCalledWith("/restock")
})

it("writes nothing when the form is wrong", async () => {
  const result = await actions.savePayment({ ...paymentInput, amount: 0 })

  expect(result).toEqual({ success: false, error: expect.any(String) })
  expect(tables.restock_payments).toEqual([])
})

describe("saveManualBalance", () => {
  it("dates the balance in Jakarta and marks what was paid up to that day", async () => {
    tables.restock_payments.push(
      row({ id: "today", paid_on: "2026-12-23" }),
      row({ id: "old", paid_on: "2026-09-05" }),
      row({ id: "later", paid_on: "2026-12-24" }),
      row({ id: "unpaid" }),
      row({ id: "done", ...inBalance })
    )

    // What the balance form lists before the save.
    const listed = tickedByBalance(
      tables.restock_payments.map((p) => ({ id: p.id, paidOn: p.paid_on, inBalanceAt: p.in_balance_at }) as Payment),
      "2026-12-23"
    )

    expect(await actions.saveManualBalance(0)).toEqual({ success: true })

    expect(tables.restock_plan_settings[0]).toMatchObject({ manual_balance: 0, manual_balance_on: "2026-12-23" })
    const marked = Object.fromEntries(tables.restock_payments.map((p) => [p.id, p.in_balance_at]))
    expect(marked).toEqual({
      today: "2026-12-22T20:00:00.000Z", old: "2026-12-22T20:00:00.000Z", later: null, unpaid: null,
      done: "2026-12-21T00:00:00Z",
    })
    expect(listed.map((p) => p.id)).toEqual(["today", "old"])
  })

  it("marks no payment when the balance is not saved", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-12-20" }))
    connect({ restock_plan_settings: "boom" })

    expect((await actions.saveManualBalance(5)).success).toBe(false)
    expect(tables.restock_payments[0].in_balance_at).toBeNull()
  })

  it("says so when there is no settings row", async () => {
    tables.restock_plan_settings.length = 0

    expect((await actions.saveManualBalance(5)).success).toBe(false)
  })

  it("takes the balance of an overdrawn account, and marks what was paid as with any other", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-12-20" }))
    expect(await actions.saveManualBalance("-8400000")).toEqual({ success: true })
    expect(tables.restock_plan_settings[0].manual_balance).toBe(-8_400_000)
    expect(tables.restock_payments[0].in_balance_at).not.toBeNull()
  })

  it("rejects what is no amount", async () => {
    expect((await actions.saveManualBalance("-")).error).toBe("Enter the balance in whole rupiah, with a minus in front if the account is overdrawn.")
    expect(tables.restock_plan_settings[0].manual_balance).toBeNull()
  })
})

it("saves the plan settings", async () => {
  await actions.savePlanSettings(settingsInput)

  expect(tables.restock_plan_settings[0]).toMatchObject({ share_percent: 50, min_balance: 1_000_000 })
})

it("saves a product's plan once, checked today", async () => {
  await actions.savePlanProduct(productInput)
  await actions.savePlanProduct({ ...productInput, supplierCost: 2 })

  expect(tables.restock_plan_products).toEqual([
    expect.objectContaining({ ...cerviBox, sku: "Cervi-001", supplier_cost: 2, packaging_cost: null, costs_checked_on: "2026-12-23" }),
  ])
})

describe("setting up a product that Settings listed as new", () => {
  const input = { ...productInput, isNew: true, sku: "Cervi-002", cartonSize: 5, minQuantity: 10, packagingCost: 0 }
  const changed = { success: false, error: "This product has just been set up. Refresh the page." }

  it("makes its row", async () => {
    expect(await actions.savePlanProduct(input)).toEqual({ success: true })
    expect(tables.restock_plan_products[1]).toMatchObject({ sku: "Cervi-002", carton_size: 5, min_quantity: 10, supplier_cost: 1, packaging_cost: 0 })
    expect(tables.restock_plan_products[1]).not.toHaveProperty("isNew")
  })

  it("leaves a row alone that someone made since", async () => {
    tables.restock_plan_products.push({ sku: "Cervi-002", supplier_cost: 9_000, packaging_cost: null, ...cerviBox, carton_size: 5, min_quantity: 10, is_planned: true })
    const before = structuredClone(tables)
    expect(await actions.savePlanProduct(input)).toEqual(changed)
    // An unknown cost is not a cost of nothing.
    expect(await actions.savePlanProduct({ ...input, supplierCost: 9_000 })).toEqual(changed)
    expect(tables).toEqual(before)
  })

  it("can be pressed again when only the estimates failed", async () => {
    tables.restock_payments.push(row({}))
    failOnce("restock_payments", "update")
    expect((await actions.savePlanProduct(input)).error).toContain("Press save again")
    // As the database may write a number.
    tables.restock_plan_products[1].box_length_cm = "50.0"
    expect(await actions.savePlanProduct(input)).toEqual({ success: true })
    expect(tables.restock_payments[0]).toMatchObject({ amount: 2_520_000 })
  })
})

it("keeps that a product ships inside other boxes when it is saved", async () => {
  tables.restock_plan_products[0].ships_inside = true
  await actions.savePlanProduct({ ...productInput, packagingCost: 35_000 })

  expect(tables.restock_plan_products).toEqual([expect.objectContaining({ ...cerviBox, ships_inside: true, packaging_cost: 35_000 })])
})

describe("a change that moves freight", () => {
  const typed = { id: "typed", is_estimate: false, amount: 4_000_000 }

  it("of a product's box recalculates unpaid estimates only", async () => {
    tables.restock_payments.push(row({}), row({ ...typed, batch_id: "b2" }))
    expect(await actions.savePlanProduct({ ...productInput, boxPieces: 5 })).toEqual({ success: true })

    expect(tables.restock_payments).toEqual([row({ amount: 18 * 280_000, expected_amount: 18 * 280_000 }), row({ ...typed, batch_id: "b2" })])
  })

  it("uses the spelling a category already has", async () => {
    await actions.savePlanProduct({ ...productInput, category: "umum" })
    expect(tables.restock_plan_products[0].freight_category).toBe("Umum")
  })

  it("of the usual forwarder changes no bill there is", async () => {
    const bills = [row({}), row({ id: "p2", batch_id: "b2", is_estimate: false, expected_amount: null }), row({ id: "p3", batch_id: "b3", forwarder: null })]
    tables.restock_payments.push(...structuredClone(bills))
    expect(await actions.saveFreightSettings(freightInput)).toEqual({ success: true })

    expect(tables.restock_plan_settings[0]).toMatchObject({ default_forwarder: "Natindo", packaging_days: 20, freight_days: 7 })
    expect(tables.restock_payments).toEqual(bills)
  })

  // The bill of Aci 1 was once called wrong, for good, against a calculation at Antara's price.
  it("never holds a correct bill against another forwarder's price", async () => {
    tables.restock_payments.push(row({ amount: 2_520_000, expected_amount: 2_520_000 }))
    tables.restock_freight_rates.push({ id: "r3", forwarder: "Aci 1", category: "Semi Garment", rate_per_m3: 6_000_000 })
    const bill = () => tables.restock_payments[0]
    const save = (amount: number, forwarder: string) => actions.savePayment({ ...paymentInput, id: "p1", dueOn: "2026-12-22", amount, forwarder })

    expect(await actions.saveFreightSettings({ ...freightInput, defaultForwarder: "Aci 1" })).toEqual({ success: true })
    expect(bill()).toEqual(row({ amount: 2_520_000, expected_amount: 2_520_000 }))
    // It did go with Aci 1.
    expect(await save(2_520_000, "Aci 1")).toEqual({ success: true })
    expect(bill()).toEqual(row({ amount: 2_520_000, expected_amount: null, forwarder: "Aci 1" }))
    expect(await save(4_320_000, "Aci 1")).toEqual({ success: true })
    expect(bill()).toEqual(row({ amount: 4_320_000, expected_amount: null, forwarder: "Aci 1", is_estimate: false }))
    expect(await actions.saveFreightRates([{ forwarder: "Aci 1", category: "Umum", price: 6_000_000 }])).toEqual({ success: true })
    expect(bill()).toEqual(row({ amount: 4_320_000, expected_amount: 4_320_000, forwarder: "Aci 1", is_estimate: false }))
    expect(billGap(bill().amount as number, bill().expected_amount as number)).toBeNull()
  })

  it("does not take a forwarder without any price as the usual one", async () => {
    expect(await actions.saveFreightSettings({ ...freightInput, defaultForwarder: "MTE" })).toEqual({
      success: false, error: "MTE has no prices yet. Add one in the table first.",
    })
    expect(tables.restock_plan_settings[0].default_forwarder).toBe("Antara")
  })

  it("adds, changes and removes prices", async () => {
    tables.restock_payments.push(row({}))
    const change = (forwarder: string, category: string, price: number | string | null) => ({ forwarder, category, price })
    expect(await actions.saveFreightRates([
      change("Antara", "Umum", "4000000"), change("Antara", "Liquid", 9_000_000), change("Natindo", "Umum", ""), change("Nobody", "Umum", null),
    ])).toEqual({ success: true })

    expect(tables.restock_freight_rates).toEqual([
      { id: "r1", forwarder: "Antara", category: "Umum", rate_per_m3: 4_000_000 },
      expect.objectContaining({ forwarder: "Antara", category: "Liquid", rate_per_m3: 9_000_000 }),
    ])
    expect(tables.restock_payments[0]).toMatchObject({ amount: 9 * 320_000, expected_amount: 9 * 320_000 })
  })

  it("removes no price when that would leave the usual forwarder without one", async () => {
    const before = structuredClone(tables)
    const result = await actions.saveFreightRates([
      { forwarder: "Natindo", category: "Umum", price: 5_100_000 }, { forwarder: "Antara", category: "Umum", price: "" },
    ])
    expect(result).toEqual({ success: false, error: "Antara is your usual forwarder and needs at least one price." })
    expect(tables).toEqual(before)
  })

  it("asks to confirm a very low price", async () => {
    const low = { forwarder: "Antara", category: "Umum", price: "3500" }
    expect((await actions.saveFreightRates([low])).error).toMatch(/Rp.3\.500 per m³/)
    expect(tables.restock_freight_rates[0].rate_per_m3).toBe(3_500_000)
    expect(await actions.saveFreightRates([{ ...low, confirmed: true }])).toEqual({ success: true })
    expect(tables.restock_freight_rates[0].rate_per_m3).toBe(3_500)
  })

  it("says that some prices may be saved when it stops halfway, and finishes on a second press", async () => {
    tables.restock_payments.push(row({}))
    const changes = [{ forwarder: "MTE", category: "Umum", price: 5_100_000 }, { forwarder: "Antara", category: "Umum", price: 4_000_000 }]
    failOnce("restock_freight_rates", "update")
    expect(await actions.saveFreightRates(changes)).toEqual({ success: false, error: "Some prices may have been saved. Press save again." })
    expect(tables.restock_freight_rates).toHaveLength(3)

    expect(await actions.saveFreightRates(changes)).toEqual({ success: true })
    expect(tables.restock_freight_rates).toHaveLength(3)
    expect(tables.restock_freight_rates[0].rate_per_m3).toBe(4_000_000)
    expect(tables.restock_payments[0].amount).toBe(9 * 320_000)
  })

  it("says that the prices were saved when only the estimates failed, and tries again without a change", async () => {
    connect({ restock_payments: "boom" })
    expect(await actions.saveFreightRates([{ forwarder: "Antara", category: "Umum", price: 4_000_000 }])).toEqual({
      success: false, error: "This was saved, but the freight estimates under Bills were not updated. Press save again.",
    })
    connect()
    tables.restock_payments.push(row({}))
    expect(await actions.saveFreightRates([])).toEqual({ success: true })
    expect(tables.restock_payments[0].amount).toBe(9 * 320_000)
  })
})

describe("savePackedBoxes", () => {
  const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]

  it("gives an unpaid estimate the new amount", async () => {
    tables.restock_payments.push(row({ boxes: [] }))
    expect(await actions.savePackedBoxes(packedInput)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ boxes, amount: 2_800_000, expected_amount: 2_800_000 })])
  })

  it.each([{ is_estimate: false }, { is_estimate: false, is_disputed: true }, { is_disputed: true }, { paid_on: "2026-12-20" }])(
    "changes only the calculation of a bill with %j", async (values) => {
      tables.restock_payments.push(row(values))
      await actions.savePackedBoxes(packedInput)
      expect(tables.restock_payments).toEqual([row({ ...values, boxes, expected_amount: 2_800_000 })])
    },
  )

  it("goes back to the usual boxes", async () => {
    tables.restock_payments.push(row({ boxes }))
    expect(await actions.savePackedBoxes({ ...packedInput, lines: [] })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ boxes: null, amount: 2_520_000, expected_amount: 2_520_000 })])
  })

  it("saves the category that was missing, for a product Settings knows and for one it does not", async () => {
    tables.restock_plan_products.push({ sku: "Cervi-002", supplier_cost: null, packaging_cost: null, ...cerviBox, freight_category: null, box_pieces: null, ships_inside: true })
    tables.inventory_purchase_batch_items = [{ batch_id: "b1", sku: "Cervi-002", quantity: 20 }, { batch_id: "b1", sku: "New", quantity: 5 }]
    tables.restock_payments.push(row({ is_estimate: false }))
    const line = { boxes: 1, lengthCm: 40, widthCm: 30, heightCm: 20 }
    const input = { id: "p1", lines: [{ skus: ["Cervi-002"], ...line }, { skus: ["New"], ...line }], categories: { "Cervi-002": "umum", New: "Umum" } }

    expect(await actions.savePackedBoxes({ ...input, categories: { New: "Umum" } })).toEqual({
      success: false, error: "Choose a freight category for CerviCloud Case.",
    })
    expect(await actions.savePackedBoxes(input)).toEqual({ success: true })

    expect(tables.restock_plan_products.slice(1)).toMatchObject([
      { sku: "Cervi-002", freight_category: "Umum", ships_inside: true },
      { sku: "New", freight_category: "Umum", is_planned: true, carton_size: 1, min_quantity: 1, costs_checked_on: "2026-12-23" },
    ])
    expect(tables.restock_payments[0]).toMatchObject({ amount: 1_000, expected_amount: 168_000 })
  })

  describe("that also sets a category another shipment needs", () => {
    const input = { id: "p1", lines: [{ skus: ["Cervi-002"], boxes: 1, lengthCm: 50, widthCm: 40, heightCm: 40 }], categories: { "Cervi-002": "umum" } }
    beforeEach(() => {
      tables.restock_plan_products.push({ sku: "Cervi-002", supplier_cost: null, packaging_cost: null, ...cerviBox, freight_category: null, ships_inside: true })
      tables.inventory_purchase_batches.push({ id: "b2", shipping_mode: "sea" })
      tables.inventory_purchase_batch_items = [{ batch_id: "b1", sku: "Cervi-002", quantity: 20 }, { batch_id: "b2", sku: "Cervi-002", quantity: 10 }]
      tables.restock_payments.push(row({}), row({ id: "p2", batch_id: "b2" }))
    })
    const finished = () => {
      expect(tables.restock_payments).toMatchObject([
        { id: "p1", amount: 280_000, expected_amount: 280_000, boxes: input.lines }, { id: "p2", amount: 280_000, expected_amount: 280_000 },
      ])
    }

    it("repairs both on a second press after the bill was not saved", async () => {
      failOnce("restock_payments", "update")
      expect((await actions.savePackedBoxes(input)).success).toBe(false)
      expect(tables.restock_plan_products[1].freight_category).toBe("Umum")
      expect(await actions.savePackedBoxes(input)).toEqual({ success: true })
      finished()
    })

    it("repairs the others on a second press after only the bill was saved", async () => {
      tables.restock_payments.reverse()
      const all = fakeSupabase(tables) as unknown as { from: (name: string) => unknown }
      let updates = 0
      mocks.service = { from(name: string) {
        const query = all.from(name) as { update: (values: Row) => unknown }
        if (name !== "restock_payments") return query
        const run = query.update.bind(query)
        query.update = (values) => {
          updates += 1
          if (updates === 2) throw new Error("boom")
          return run(values)
        }
        return query
      } }
      expect(await actions.savePackedBoxes(input)).toEqual({
        success: false, error: "This was saved, but the freight estimates under Bills were not updated. Press save again.",
      })
      expect(await actions.savePackedBoxes(input)).toEqual({ success: true })
      tables.restock_payments.reverse()
      finished()
    })
  })

  it("keeps the boxes when their price is not known, and drops a calculation for other boxes", async () => {
    tables.restock_freight_rates = []
    tables.restock_payments.push(row({}))
    expect(await actions.savePackedBoxes(packedInput)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ boxes, expected_amount: null })])

    tables.restock_payments = [row({ is_estimate: false }), row({ id: "p2", batch_id: "b2" })]
    connect()
    await actions.savePackedBoxes(packedInput)
    expect(tables.restock_payments[0]).toEqual(row({ is_estimate: false, boxes, expected_amount: null }))

    // The higher amount stays reserved.
    tables.restock_payments = [row({ is_estimate: false, is_disputed: true })]
    connect()
    await actions.savePackedBoxes(packedInput)
    expect(tables.restock_payments[0]).toEqual(row({ is_estimate: false, is_disputed: true, boxes }))
  })

  it.each<[string, () => void]>([
    ["is no freight", () => (tables.restock_payments[0].kind = "packaging")],
    ["belongs to no shipment", () => (tables.restock_payments[0].batch_id = null)],
    ["goes by air", () => (tables.inventory_purchase_batches[0].shipping_mode = "air")],
    ["is one of two for its shipment", () => tables.restock_payments.push(row({ id: "p2" }))],
    ["is gone", () => (tables.restock_payments[0].id = "other")],
  ])("refuses for a bill that %s", async (_, change) => {
    tables.restock_payments.push(row({}))
    change()
    const before = structuredClone(tables)
    expect(await actions.savePackedBoxes(packedInput)).toEqual({ success: false, error: expect.any(String) })
    expect(tables).toEqual(before)
  })

  it.each([null, {}, { ...packedInput, lines: null }, { ...packedInput, id: 5 }, { ...packedInput, lines: [{ skus: "Cervi-001" }] }])("refuses %j", async (input) => {
    tables.restock_payments.push(row({}))
    expect((await actions.savePackedBoxes(input as typeof packedInput)).success).toBe(false)
    expect(tables.restock_payments).toEqual([row({})])
  })
})

describe("setPaymentDisputed", () => {
  it("marks a typed bill and takes the mark off again, without changing an amount", async () => {
    tables.restock_payments.push(row({ is_estimate: false }))
    expect(await actions.setPaymentDisputed("p1", true)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ is_estimate: false, is_disputed: true })])
    expect(await actions.setPaymentDisputed("p1", false)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ is_estimate: false })])
  })

  it.each([
    [{ is_estimate: true }, "Type the amount on the forwarder's bill first."], [{ is_estimate: false, paid_on: "2026-12-20" }, "This bill is already paid."],
    [{ is_estimate: false, kind: "packaging" }, "Only a freight bill can wait for a corrected invoice."],
  ])("does not mark one with %j, but always takes a mark off", async (values, error) => {
    tables.restock_payments.push(row(values))
    expect(await actions.setPaymentDisputed("p1", true)).toEqual({ success: false, error })
    tables.restock_payments[0].is_disputed = true
    expect(await actions.setPaymentDisputed("p1", false)).toEqual({ success: true })
    expect(tables.restock_payments[0].is_disputed).toBe(false)
  })

  it("says when the bill is gone, and refuses what is no tick", async () => {
    expect((await actions.setPaymentDisputed("nope", true)).success).toBe(false)
    tables.restock_payments.push(row({ is_estimate: false }))
    expect((await actions.setPaymentDisputed("p1", "yes" as unknown as boolean)).success).toBe(false)
    expect(tables.restock_payments).toEqual([row({ is_estimate: false })])
  })
})

it("adds, changes and removes a closure", async () => {
  await actions.saveClosure(closureInput)
  const { id } = tables.restock_closures[0] as { id: string }
  await actions.saveClosure({ ...closureInput, id, name: "New year" })

  expect(tables.restock_closures).toEqual([expect.objectContaining({ id, name: "New year" })])

  expect(await actions.deleteClosure(id)).toEqual({ success: true })
  expect(tables.restock_closures).toEqual([])
})

it("says when the closure to change is gone", async () => {
  expect((await actions.saveClosure({ ...closureInput, id: "nope" })).success).toBe(false)
  expect(tables.restock_closures).toEqual([])
})

describe("savePayment", () => {
  it("adds a bill of its own", async () => {
    expect(await actions.savePayment(paymentInput)).toEqual({ success: true })

    expect(tables.restock_payments).toEqual([
      expect.objectContaining({
        batch_id: null, kind: "other", invoice: null, amount: 5_000, due_on: "2027-01-15",
        paid_on: null, in_balance_at: null, expense_ref: null, is_estimate: false,
      }),
    ])
  })

  it("makes a changed estimate a real amount and keeps what it is", async () => {
    tables.restock_payments.push(row({}))

    await actions.savePayment({ ...paymentInput, id: "p1" })

    expect(tables.restock_payments).toEqual([
      row({ amount: 5_000, due_on: "2027-01-15", is_estimate: false }),
    ])
  })

  it("takes a payment out of both balances when its paid date is cleared", async () => {
    tables.restock_payments.push(row({ ...inBalance, pocket_tick: true }))

    await actions.savePayment({ ...paymentInput, id: "p1" })

    expect(tables.restock_payments[0]).toMatchObject({ paid_on: null, in_balance_at: null, expense_ref: null, pocket_tick: null })
  })

  it("keeps a paid payment in the balance", async () => {
    tables.restock_payments.push(row(inBalance))

    await actions.savePayment({ ...paymentInput, id: "p1", amount: 1_000, paidOn: "2026-12-20" })

    expect(tables.restock_payments[0]).toMatchObject({ in_balance_at: inBalance.in_balance_at, expense_ref: "z1" })
  })

  it("does not add a bill when the one to change is gone", async () => {
    expect((await actions.savePayment({ ...paymentInput, id: "nope" })).success).toBe(false)
    expect(tables.restock_payments).toEqual([])
  })
})

describe("savePayment of an estimate", () => {
  const CERVI = { amount: 2_520_000, expected_amount: 2_520_000 }
  const input = { ...paymentInput, id: "p1", dueOn: "2026-12-22", amount: 2_520_000, forwarder: "Antara" }
  const addAci = () => tables.restock_freight_rates.push({ id: "r3", forwarder: "Aci 1", category: "Umum", rate_per_m3: 6_000_000 })
  const aci = { forwarder: "Aci 1", amount: 4_320_000, expected_amount: 4_320_000 }

  // Aci 1 was once said to have billed less than calculated, though it had billed nothing.
  it("stays one with a new due date, so another forwarder's freight becomes its amount", async () => {
    tables.restock_payments.push(row(CERVI))
    addAci()
    expect(await actions.savePayment({ ...input, dueOn: "2027-02-10" })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ ...CERVI, due_on: "2027-02-10" })])
    await actions.savePayment({ ...input, dueOn: "2027-02-10", forwarder: "Aci 1" })
    expect(tables.restock_payments).toEqual([row({ ...aci, due_on: "2027-02-10" })])
  })

  it("stays one with a due date and a note while its freight is not known, and takes it once it is", async () => {
    tables.restock_payments.push(row(CERVI))
    tables.restock_freight_rates.push({ id: "r3", forwarder: "Aci 1", category: "Liquid", rate_per_m3: 6_000_000 })
    await actions.savePayment({ ...input, forwarder: "Aci 1" })
    const typed = { ...input, forwarder: "Aci 1", dueOn: "2027-02-10", note: "Asked for a price" }
    await actions.savePayment(typed)
    const saved = { forwarder: "Aci 1", due_on: "2027-02-10", note: "Asked for a price" }
    expect(tables.restock_payments).toEqual([row({ ...CERVI, ...saved, expected_amount: null })])
    expect(await actions.saveFreightRates([{ forwarder: "Aci 1", category: "Umum", price: 6_000_000 }])).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ ...aci, ...saved })])
  })

  it("takes a freight that became known in the same save", async () => {
    tables.restock_payments.push(row({ ...CERVI, forwarder: "Aci 1", expected_amount: null }))
    addAci()
    await actions.savePayment({ ...input, forwarder: "Aci 1", note: "Late" })
    expect(tables.restock_payments).toEqual([row({ ...aci, note: "Late" })])
  })

  it("of packaging or the supplier stays one with a due date or a note", async () => {
    for (const kind of ["packaging", "supplier"]) {
      const estimate = { kind, forwarder: null, expected_amount: null }
      tables.restock_payments = [row(estimate)]
      connect()
      await actions.savePayment({ ...paymentInput, id: "p1", amount: 1_000, dueOn: "2027-01-20", note: "Late" })
      expect(tables.restock_payments).toEqual([row({ ...estimate, due_on: "2027-01-20", note: "Late" })])
      await actions.savePayment({ ...paymentInput, id: "p1", amount: 1_001 })
      expect(tables.restock_payments[0]).toMatchObject({ amount: 1_001, is_estimate: false })
    }
  })

  it("of the supplier that is already paid stays one with a note, and is confirmed by an amount, a date or his word", async () => {
    const paid = { kind: "supplier", forwarder: null, expected_amount: null, paid_on: "2026-12-20" }
    const same = { ...paymentInput, id: "p1", amount: 1_000, dueOn: "2026-12-22", paidOn: "2026-12-20" }
    tables.restock_payments.push(row(paid))
    await actions.savePayment({ ...same, note: "Asked" })
    expect(tables.restock_payments).toEqual([row({ ...paid, note: "Asked" })])
    for (const change of [{ amount: 1_001 }, { paidOn: "2026-12-21" }, { isBilled: true }]) {
      tables.restock_payments = [row(paid)]
      connect()
      expect(await actions.savePayment({ ...same, ...change })).toEqual({ success: true })
      expect(tables.restock_payments[0].is_estimate).toBe(false)
    }
  })

  it("never gives a paid one another amount than he sent", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-12-20", expected_amount: null }))
    await actions.savePayment({ ...paymentInput, id: "p1", amount: 1_000, dueOn: "2026-12-22", paidOn: "2026-12-20", note: "Late" })
    expect(tables.restock_payments[0]).toMatchObject({ amount: 1_000, is_estimate: true, note: "Late" })
  })

  it("becomes the bill when he says that the bill has this amount", async () => {
    tables.restock_payments.push(row(CERVI))
    await actions.savePayment({ ...input, isBilled: true })
    expect(tables.restock_payments).toEqual([row({ ...CERVI, is_estimate: false })])

    // Also of another forwarder: the billed amount stays beside the calculation.
    tables.restock_payments = [row(CERVI)]
    connect()
    addAci()
    await actions.savePayment({ ...input, forwarder: "Aci 1", isBilled: true })
    expect(tables.restock_payments).toEqual([row({ ...aci, amount: 2_520_000, is_estimate: false })])
  })
})

describe("savePayment of a part of a bill", () => {
  const supplier = { kind: "supplier", forwarder: null, expected_amount: null, amount: 18_000_000, paid_on: "2026-12-22" }
  const part = { ...paymentInput, id: "p1", amount: 6_000_000, dueOn: "2026-12-22", paidOn: "2026-12-22" }
  const paid = row({ ...supplier, amount: 6_000_000, is_estimate: false })
  const rest = {
    id: expect.any(String), batch_id: "b1", kind: "other", invoice: null, amount: 12_000_000, due_on: "2026-12-23", paid_on: null, in_balance_at: null,
    expense_ref: null, is_estimate: true, note: "Rest of the supplier bill for CerviCloud Pillow 90, ordered Dec 21", forwarder: null,
    expected_amount: null, is_disputed: false, boxes: null,
  }
  beforeEach(() => {
    tables.inventory_purchase_batches[0].order_date = "2026-12-21"
    tables.restock_payments.push(row(supplier))
  })

  it("keeps the rest as a bill of its own when he says it is still to pay", async () => {
    expect(await actions.savePayment({ ...part, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([paid, rest])
  })

  it("is due with the bill it is the rest of", async () => {
    Object.assign(tables.restock_payments[0], { paid_on: null, due_on: "2027-01-15" })
    await actions.savePayment({ ...part, dueOn: "2026-12-23", isRestDue: true })
    expect(tables.restock_payments[1]).toMatchObject({ amount: 12_000_000, due_on: "2027-01-15" })
  })

  it("adds nothing when he says no", async () => {
    expect(await actions.savePayment({ ...part, isRestDue: false })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([paid])
  })

  it("changes nothing until he has answered", async () => {
    expect(await actions.savePayment(part)).toEqual({ success: false, error: "Is the rest, Rp 12.0M, still to pay? Say yes or no, then save again. If you do not see this question, refresh the page." })
    expect(tables.restock_payments).toEqual([row(supplier)])
  })

  it.each<[string, Row]>([["an amount within 5%", { amount: 17_110_000 }], ["no paid date", { paidOn: null }]])("ignores the answer with %s", async (_, change) => {
    expect(await actions.savePayment({ ...part, ...change, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments).toHaveLength(1)
  })

  it("saves neither when one of them fails", async () => {
    failOnce("restock_payments", "insert")
    expect((await actions.savePayment({ ...part, isRestDue: true })).success).toBe(false)
    expect(tables.restock_payments).toEqual([row(supplier)])
    failOnce("restock_payments", "update")
    expect((await actions.savePayment({ ...part, isRestDue: true })).success).toBe(false)
    expect(tables.restock_payments).toEqual([row(supplier)])
    // A second press finishes it.
    expect(await actions.savePayment({ ...part, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([paid, rest])
  })

  it("keeps the rest when only the answer of the save was lost", async () => {
    const db = fakeSupabase(tables) as unknown as { from: (name: string) => { update: (values: Row) => unknown } }
    mocks.service = {
      from(name: string) {
        const query = db.from(name)
        query.update = (values) => {
          Object.assign(tables.restock_payments[0], values)
          throw new Error("fetch failed")
        }
        return query
      },
    }
    expect(await actions.savePayment({ ...part, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([paid, rest])
  })

  it("leaves no rest behind when the bill was changed meanwhile", async () => {
    meanwhile(() => tables.restock_payments.splice(0, 1, row({ ...supplier, amount: 7_000 })))
    expect((await actions.savePayment({ ...part, isRestDue: true })).success).toBe(false)
    expect(tables.restock_payments).toEqual([row({ ...supplier, amount: 7_000 })])
  })

  it("pays a rest in parts too, and a bill of its own", async () => {
    await actions.savePayment({ ...part, isRestDue: true })
    const { id } = tables.restock_payments[1] as { id: string }
    await actions.savePayment({ ...part, id, note: rest.note, amount: 10_000_000, isRestDue: true })
    expect(tables.restock_payments[2]).toMatchObject({ amount: 2_000_000, note: rest.note, batch_id: "b1" })

    tables.restock_payments = [row({ kind: "other", batch_id: null, note: "Boxes", forwarder: null, expected_amount: null, is_estimate: false })]
    connect()
    await actions.savePayment({ ...part, amount: 400, note: "Boxes", isRestDue: true })
    expect(tables.restock_payments[1]).toMatchObject({ amount: 600, note: "Rest of Boxes", batch_id: null, kind: "other" })
  })

  it("still keeps the rest when the shipment cannot be read for its note", async () => {
    connect({ inventory_purchase_batches: "boom" })
    expect(await actions.savePayment({ ...part, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments[1]).toMatchObject({ amount: 12_000_000, note: "Rest of the supplier bill", batch_id: "b1" })
  })

  it.each([[6_000_000, 2_520_000], [2_520_000, 6_000_000]])("counts what is owed of a disputed bill, not more or less: billed %i, calculated %i", async (amount, expected_amount) => {
    const bill = row({ invoice: "INV1", amount, expected_amount, is_disputed: true, is_estimate: false })
    const freight = { ...part, amount: 2_000_000 }
    const counted = () => tables.restock_payments.reduce((sum, { amount, expected_amount, is_disputed }) =>
      sum + reservedAmount({ amount: Number(amount), expectedAmount: expected_amount as number | null, isDisputed: is_disputed as boolean }), 0)
    tables.restock_payments = [{ ...bill }]
    connect()
    expect(await actions.savePayment({ ...freight, isRestDue: true })).toEqual({ success: true })
    expect(tables.restock_payments).toMatchObject([{ amount: 2_000_000, is_disputed: false, expected_amount }, { kind: "other", amount: 4_000_000 }])
    expect(counted()).toBe(6_000_000)

    // Without a rest nothing else holds the money, so it stays as it was.
    tables.restock_payments = [{ ...bill }]
    connect()
    await actions.savePayment({ ...freight, isRestDue: false })
    expect(tables.restock_payments).toMatchObject([{ amount: 2_000_000, is_disputed: true }])
  })

  it("sends a further payment for the same bill to Add a payment", async () => {
    expect((await actions.savePayment({ ...paymentInput, batchId: "b1", kind: "supplier" })).error).toBe(
      'That shipment already has this bill. Change that one, or put a further amount under "Add a bill".',
    )
  })
})

describe("savePayment while the bill changes", () => {
  it.each([{ paid_on: "2026-12-22" }, { amount: 7_000 }, { is_estimate: false }, { is_disputed: true }])("overwrites nothing after %j", async (change) => {
    tables.restock_payments.push(row({}))
    // A new row, not the one the save has read.
    meanwhile(() => tables.restock_payments.splice(0, 1, row(change)))
    const input = { ...paymentInput, id: "p1", forwarder: "Natindo" }
    expect(await actions.savePayment(input)).toEqual({ success: false, error: "This bill was changed meanwhile. Check it and save again." })
    expect(tables.restock_payments).toEqual([row(change)])
    expect(await actions.savePayment({ ...input, forwarder: "Antara" })).toEqual({ success: true })
  })
})

describe("savePayment with another forwarder", () => {
  const save = (values: Row = {}) => actions.savePayment({ ...paymentInput, id: "p1", dueOn: "2026-12-22", amount: 1_000, forwarder: "Natindo", ...values })
  const boxes = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
  beforeEach(() => {
    tables.restock_freight_rates.push({ id: "r3", forwarder: "Aci 1", category: "Liquid", rate_per_m3: 6_000_000 })
  })

  it("gives an estimate its amount, and it stays an estimate", async () => {
    tables.restock_payments.push(row({}))
    expect(await save()).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ forwarder: "Natindo", amount: 2_880_000, expected_amount: 2_880_000 })])
  })

  it("prices the boxes really packed", async () => {
    tables.restock_payments.push(row({ boxes }))
    await save()
    expect(tables.restock_payments).toEqual([row({ boxes, forwarder: "Natindo", amount: 3_200_000, expected_amount: 3_200_000 })])
  })

  it("keeps an estimate's money set aside when the new freight is not known", async () => {
    tables.restock_payments.push(row({}))
    await save({ forwarder: "Aci 1" })
    expect(tables.restock_payments).toEqual([row({ forwarder: "Aci 1", expected_amount: null })])
  })

  it.each([{ amount: 6_000 }, { paidOn: "2026-12-22" }])("takes an estimate with %j as the real bill", async (values) => {
    tables.restock_payments.push(row({}))
    await save(values)
    expect(tables.restock_payments).toEqual([
      row({ forwarder: "Natindo", expected_amount: 2_880_000, is_estimate: false, amount: values.amount ?? 1_000, paid_on: values.paidOn ?? null }),
    ])
  })

  it.each([{ is_estimate: false }, { is_estimate: false, is_disputed: true }])("keeps the amount of a bill with %j", async (values) => {
    tables.restock_payments.push(row(values))
    await save()
    expect(tables.restock_payments).toEqual([row({ ...values, forwarder: "Natindo", expected_amount: 2_880_000 })])
    await save({ forwarder: "Aci 1" })
    expect(tables.restock_payments).toEqual([row({ ...values, forwarder: "Aci 1", expected_amount: null })])
  })

  it("keeps the calculation while the forwarder stays, also one that is no longer in the table", async () => {
    tables.restock_payments.push(row({ forwarder: "Gone", is_estimate: false }))
    await save({ forwarder: "Gone" })
    expect(tables.restock_payments).toEqual([row({ forwarder: "Gone", is_estimate: false })])
  })

  it("remembers the forwarder the form showed for a bill without one, so that a new usual one does not take it over", async () => {
    tables.restock_payments.push(row({ forwarder: null, expected_amount: null }))
    tables.restock_plan_settings[0].default_forwarder = "Aci 1"
    await save({ amount: 6_000, forwarder: "Aci 1" })
    expect(tables.restock_payments).toEqual([row({ amount: 6_000, forwarder: "Aci 1", expected_amount: null, is_estimate: false })])
  })

  it("does not price a whole shipment for one of its two bills", async () => {
    tables.restock_payments.push(row({}), row({ id: "p2" }))
    await save()
    expect(tables.restock_payments[0]).toEqual(row({ forwarder: "Natindo", expected_amount: null }))
  })

  it.each([
    ["for a paid bill", { paid_on: "2026-12-20" }, "Natindo"], ["for a bill that is no freight", { kind: "packaging", forwarder: null }, "Natindo"],
    ["that is not in the table", {}, "Nobody"],
  ])("refuses one %s", async (_, values, forwarder) => {
    tables.restock_payments.push(row(values))
    expect(await save({ forwarder })).toEqual({ success: false, error: expect.any(String) })
    expect(tables.restock_payments).toEqual([row(values)])
  })
})

describe("savePayment with a paid date long past", () => {
  const refused = { success: false, error: "Check the year of the paid date." }

  // In Jakarta today is 23 December 2026, so 180 days back is 26 June.
  it("counts the 180 days from the Jakarta day", async () => {
    expect(await actions.savePayment({ ...paymentInput, paidOn: "2026-06-25" })).toEqual(refused)
    expect(tables.restock_payments).toEqual([])
    expect(await actions.savePayment({ ...paymentInput, paidOn: "2026-06-26" })).toEqual({ success: true })
  })

  it("still saves a payment whose stored old date is left as it is", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-01-05" }))

    expect(await actions.savePayment({ ...paymentInput, id: "p1", paidOn: "2026-01-05" })).toEqual({ success: true })

    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, paid_on: "2026-01-05", in_balance_at: null })
  })

  it("refuses to move a paid date to an old one", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-01-05" }))
    const before = structuredClone(tables)

    expect(await actions.savePayment({ ...paymentInput, id: "p1", paidOn: "0026-12-22" })).toEqual(refused)
    expect(tables).toEqual(before)
  })
})

describe("savePayment for a shipment", () => {
  const bill = { ...paymentInput, batchId: "b1", kind: "freight" as const }

  it("adds the bill the shipment lacks", async () => {
    tables.restock_payments.push(row({ id: "s", kind: "supplier" }), row({ id: "x", batch_id: "b2" }))

    expect(await actions.savePayment(bill)).toEqual({ success: true })

    expect(tables.restock_payments).toHaveLength(3)
    expect(tables.restock_payments[2]).toMatchObject({
      batch_id: "b1", kind: "freight", amount: 5_000, is_estimate: false, in_balance_at: null, forwarder: "Antara",
    })
  })

  it("puts what the usual boxes give beside a freight bill typed by hand, and leaves it empty when unknown", async () => {
    await actions.savePayment(bill)
    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, expected_amount: 2_520_000 })

    tables.restock_payments = []
    tables.restock_freight_rates = []
    connect()
    await actions.savePayment(bill)
    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, expected_amount: null })
  })

  it("calculates a freight bill that had no calculation when it is saved, and leaves an older one", async () => {
    tables.restock_payments.push(row({ is_estimate: false, expected_amount: null }))
    await actions.savePayment({ ...paymentInput, id: "p1" })
    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, expected_amount: 2_520_000 })

    tables.restock_freight_rates[0].rate_per_m3 = 1
    await actions.savePayment({ ...paymentInput, id: "p1" })
    expect(tables.restock_payments[0]).toMatchObject({ expected_amount: 2_520_000 })
  })

  it("takes the forwarder chosen for a missing freight bill, if it is one there is", async () => {
    expect(await actions.savePayment({ ...bill, forwarder: "Nobody" })).toEqual({ success: false, error: "Nobody is not in the price table. Refresh the page." })
    expect(tables.restock_payments).toEqual([])
    expect(await actions.savePayment({ ...bill, forwarder: "Natindo" })).toEqual({ success: true })
    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, forwarder: "Natindo", expected_amount: 2_880_000 })
  })

  it("counts packaging paid before the balance was typed as already in it", async () => {
    tables.restock_plan_settings[0].manual_balance_on = "2026-12-20"

    await actions.savePayment({ ...bill, kind: "packaging", dueOn: "2026-11-27", paidOn: "2026-11-27" })

    expect(tables.restock_payments[0]).toMatchObject({ kind: "packaging", in_balance_at: "2026-12-22T20:00:00.000Z" })
  })

  it("adds local packaging beside the freight, without a forwarder", async () => {
    tables.restock_payments.push(row({}))

    expect(await actions.savePayment({ ...bill, kind: "packaging" })).toEqual({ success: true })

    expect(tables.restock_payments[1]).toMatchObject({ batch_id: "b1", kind: "packaging", amount: 5_000, forwarder: null })
  })

  it("adds a supplier payment that is not paid yet, due on the order date", async () => {
    tables.restock_plan_settings[0].manual_balance_on = "2026-12-20"

    expect(await actions.savePayment({ ...bill, kind: "supplier", dueOn: "2026-12-21", paidOn: null })).toEqual({ success: true })

    expect(tables.restock_payments).toEqual([
      expect.objectContaining({ batch_id: "b1", kind: "supplier", amount: 5_000, due_on: "2026-12-21", paid_on: null, in_balance_at: null }),
    ])
  })

  it.each([
    ["the shipment does not exist", { ...bill, batchId: "nope" }],
    ["the shipment already has that bill", bill],
  ])("refuses when %s", async (_, input) => {
    tables.restock_payments.push(row({ paid_on: "2026-12-01" }))

    expect(await actions.savePayment(input)).toEqual({ success: false, error: expect.any(String) })
    expect(tables.restock_payments).toHaveLength(1)
  })
})

describe("a paid date against the balance date", () => {
  const stamp = "2026-12-22T20:00:00.000Z"
  beforeEach(() => {
    tables.restock_plan_settings[0].manual_balance_on = "2026-12-20"
  })

  it.each([
    ["2026-12-19", stamp],
    ["2026-12-20", null],
    ["2026-12-21", null],
  ])("of %s on a new bill gives in_balance_at %s", async (paidOn, inBalanceAt) => {
    await actions.savePayment({ ...paymentInput, paidOn })
    await actions.savePayment({ ...paymentInput, paidOn, batchId: "b1", kind: "supplier" })

    expect(tables.restock_payments.map((p) => p.in_balance_at)).toEqual([inBalanceAt, inBalanceAt])
  })

  it.each([
    ["set", null, "2026-12-19", stamp],
    ["moved earlier", "2026-12-21", "2026-12-19", stamp],
    ["set on the day", null, "2026-12-20", null],
  ])("that is %s decides the tick", async (_, before, paidOn, inBalanceAt) => {
    tables.restock_payments.push(row({ paid_on: before }))

    await actions.savePayment({ ...paymentInput, id: "p1", paidOn })

    expect(tables.restock_payments[0]).toMatchObject({ paid_on: paidOn, in_balance_at: inBalanceAt })
  })

  it("that moves to after it takes the payment out, but leaves finance's mark to the sync", async () => {
    tables.restock_payments.push(row(inBalance))

    await actions.savePayment({ ...paymentInput, id: "p1", amount: 1_000, paidOn: "2026-12-21" })

    expect(tables.restock_payments[0]).toMatchObject({ in_balance_at: null, expense_ref: "z1" })
  })

  it.each([
    ["ticked", "2026-12-21", "2026-12-21T00:00:00Z"],
    ["unticked", "2026-12-19", null],
  ])("that stays leaves a payment %s by hand", async (_, paidOn, inBalanceAt) => {
    tables.restock_payments.push(row({ paid_on: paidOn, in_balance_at: inBalanceAt }))

    await actions.savePayment({ ...paymentInput, id: "p1", paidOn })

    expect(tables.restock_payments[0]).toMatchObject({ amount: 5_000, in_balance_at: inBalanceAt })
  })
})

describe("setPaymentInBalance", () => {
  it("needs a paid date", async () => {
    tables.restock_payments.push(row({}))

    expect((await actions.setPaymentInBalance("p1", true)).success).toBe(false)
    expect(tables.restock_payments).toEqual([row({})])
  })

  it("marks a paid payment, and an estimate stays one: a tick that is undone must leave no trace", async () => {
    tables.restock_payments.push(row({ paid_on: "2026-12-20" }))

    expect(await actions.setPaymentInBalance("p1", true)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ paid_on: "2026-12-20", in_balance_at: "2026-12-22T20:00:00.000Z" })])

    await actions.setPaymentInBalance("p1", false)
    expect(tables.restock_payments).toEqual([row({ paid_on: "2026-12-20" })])
  })

  it("unmarks a payment for the typed balance only", async () => {
    tables.restock_payments.push(row({ ...inBalance, is_estimate: false }))

    await actions.setPaymentInBalance("p1", false)

    expect(tables.restock_payments[0]).toMatchObject({
      paid_on: "2026-12-20", in_balance_at: null, expense_ref: "z1", is_estimate: false,
    })
  })

  it("says when the payment is gone", async () => {
    expect((await actions.setPaymentInBalance("nope", false)).success).toBe(false)
  })
})

it("removes only the chosen bill", async () => {
  tables.restock_payments.push(row({ id: "p1" }), row({ id: "p2" }))

  expect(await actions.deletePayment("p1")).toEqual({ success: true })
  expect(tables.restock_payments).toEqual([row({ id: "p2" })])
})

it("removes nothing without an id", async () => {
  tables.restock_payments.push(row({}))

  expect((await actions.deletePayment("")).success).toBe(false)
  expect(tables.restock_payments).toHaveLength(1)
})

describe("refreshFinancePocket", () => {
  const paid = () => row({ id: "p1", paid_on: "2026-12-22" })

  it("reads finance once, stores it and marks what it shows", async () => {
    tables.restock_payments = [paid()]
    expect(await actions.refreshFinancePocket()).toEqual({ success: true })
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith("2026-12-23")
    expect(tables.restock_balance_snapshots).toMatchObject([{ balance: -8_400_000, share_percent: 40, expenses_through: "2026-12-22" }])
    expect(tables.restock_payments[0].expense_ref).toBe("2026-12-22|Shipping Cost")
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/restock")
  })

  it("says that finance is not connected while the server has no key", async () => {
    mocks.isConnected = false
    expect(await actions.refreshFinancePocket()).toEqual({ success: false, error: "The finance balance is not connected yet." })
    expect(mocks.read).not.toHaveBeenCalled()
    expect(tables.restock_balance_snapshots).toEqual([])
  })

  it("does not read finance for a visitor who is not signed in", async () => {
    mocks.user = null
    expect((await actions.refreshFinancePocket()).success).toBe(false)
    expect(mocks.read).not.toHaveBeenCalled()
  })

  it.each([
    ["The finance pocket needs a new key", "The finance pocket needs a new key."],
    ["The finance pocket is from before the last upload. Open finance's page once, then try again.", "The finance pocket is from before the last upload. Open finance's page once, then try again."],
    ["The finance pocket has no usable pockets.restock.percent", "The finance pocket is missing its share of income. Ask finance to check it."],
    ["The finance pocket answered with 500", "The finance pocket did not answer. Try again in a few minutes."],
    ["FINANCE_POCKET_PRIVATE_KEY is not set", "The finance balance could not be read. Try again in a few minutes."],
    ["connect ECONNREFUSED -----BEGIN PRIVATE KEY-----", "The finance balance could not be read. Try again in a few minutes."],
  ])("after %j says %j and keeps the last reading", async (thrown, error) => {
    const last = { id: 1, balance: 5 }
    tables.restock_balance_snapshots = [{ ...last }]
    mocks.read.mockRejectedValueOnce(new Error(thrown))
    expect(await actions.refreshFinancePocket()).toEqual({ success: false, error })
    expect(tables.restock_balance_snapshots).toEqual([last])
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("PRIVATE KEY-----")
  })

  it("keeps the technical name of what is missing for the log", async () => {
    mocks.read.mockRejectedValueOnce(new Error("The finance pocket has no usable cashNow"))
    expect((await actions.refreshFinancePocket()).error).not.toContain("cashNow")
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("no usable cashNow")
  })

  it("does no harm when pressed twice at once", async () => {
    tables.restock_payments = [paid(), row({ id: "p2", amount: 7_000, paid_on: "2026-12-22" })]
    const results = await Promise.all([actions.refreshFinancePocket(), actions.refreshFinancePocket()])
    expect(results).toEqual([{ success: true }, { success: true }])
    expect(tables.restock_payments.map((bill) => bill.expense_ref)).toEqual(["2026-12-22|Shipping Cost", null])
  })
})

describe("setPocketTick", () => {
  it.each([true, false, null])("stores %j and touches no other mark", async (tick) => {
    tables.restock_payments = [row({ ...inBalance, pocket_tick: tick === null ? true : null })]
    expect(await actions.setPocketTick("p1", tick)).toEqual({ success: true })
    expect(tables.restock_payments).toEqual([row({ ...inBalance, pocket_tick: tick })])
  })

  it("needs a paid bill that is still there, and a clear answer", async () => {
    tables.restock_payments = [row({})]
    expect((await actions.setPocketTick("p1", true)).error).toBe("Add the date you paid it first.")
    expect((await actions.setPocketTick("p9", true)).error).toBe("That bill is gone. Refresh the page.")
    expect((await actions.setPocketTick("p1", "yes" as never)).success).toBe(false)
    expect(tables.restock_payments).toEqual([row({})])
  })
})

describe("a new amount on a bill that finance's expenses hold", () => {
  const save = (amount: number, values: Row = {}) =>
    actions.savePayment({ ...paymentInput, id: "p1", amount, paidOn: "2026-12-20", forwarder: null, ...values })

  it("gives the expense back, for the next reading to match again", async () => {
    tables.restock_payments = [row({ ...inBalance, kind: "packaging", forwarder: null, expected_amount: null, is_estimate: false, pocket_tick: true })]
    expect(await save(2_000)).toEqual({ success: true })
    expect(tables.restock_payments[0]).toMatchObject({ amount: 2_000, expense_ref: null, pocket_tick: true, in_balance_at: inBalance.in_balance_at })
  })

  it("keeps it when only a note or a date changes", async () => {
    tables.restock_payments = [row({ ...inBalance, kind: "packaging", forwarder: null, expected_amount: null, is_estimate: false })]
    expect(await save(1_000, { note: "x", dueOn: "2027-01-20" })).toEqual({ success: true })
    expect(tables.restock_payments[0].expense_ref).toBe("z1")
  })
})

describe("receipt numbers", () => {
  const FAILED = { found: null, problem: "Receipt not found. Check the number." }
  const receipt = (values: Row = {}): Row => ({
    receipt: "TEST1234", batch_id: "b1", forwarder: "Antara", china_on: null, checked_at: null, problem: null, asked_at: "2026-12-22T19:00:00Z", ...values,
  })
  const save = (typed: unknown, batchId = "b1") => actions.saveReceipt({ batchId, receipt: typed } as never)
  beforeEach(() => {
    tables.inventory_purchase_batches = [
      { id: "b1", shipping_mode: "sea", order_date: "2026-12-08", arrival_date: null, restock_status: "in_transit", forwarder_received_date: null },
      { id: "b2", shipping_mode: "sea", order_date: "2026-12-04", arrival_date: null, restock_status: "in_transit", forwarder_received_date: null },
      { id: "b3", shipping_mode: "sea", order_date: "2026-10-01", arrival_date: "2026-11-10", restock_status: "arrived", forwarder_received_date: null },
    ]
  })

  it("puts spaces and lower case right, saves the number and reads it at once", async () => {
    expect(await save(" test 1234\u00a0")).toEqual({ success: true })
    expect(mocks.readTracking).toHaveBeenCalledExactlyOnceWith("TEST1234", { from: "2026-12-08", to: "2026-12-23" }, 15_000)
    expect(tables.restock_tracking).toMatchObject([{ receipt: "TEST1234", batch_id: "b1", china_on: "2026-12-14", problem: null }])
    expect(tables.inventory_purchase_batches.map((batch) => batch.forwarder_received_date)).toEqual(["2026-12-14", null, null])
    expect(tables.inventory_purchase_batches[0].restock_status).toBe("in_transit")
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/restock")
  })

  it("keeps a number the forwarder does not know, with the reason beside it", async () => {
    mocks.readTracking.mockResolvedValue(FAILED)
    expect(await save("TEST1234")).toEqual({ success: true })
    expect(tables.restock_tracking).toMatchObject([{ receipt: "TEST1234", problem: FAILED.problem }])
    expect(tables.restock_tracking[0].checked_at ?? null).toBeNull()
  })

  it("keeps the number when the reading breaks", async () => {
    mocks.readTracking.mockRejectedValue(new Error("boom"))
    expect(await save("TEST1234")).toEqual({ success: true })
    expect(tables.restock_tracking).toHaveLength(1)
  })

  it.each(["", "AB12", "TEST-1234", "TEST1234TEST12345", "../TEST1234", null, 12345678])("refuses %j and asks nobody", async (typed) => {
    expect(await save(typed)).toEqual({ success: false, error: "Type the receipt number: 6 to 16 letters and numbers." })
    expect(tables.restock_tracking).toEqual([])
    expect(mocks.readTracking).not.toHaveBeenCalled()
  })

  it("adds a second number to a shipment", async () => {
    tables.restock_tracking = [receipt()]
    expect(await save("TEST5678")).toEqual({ success: true })
    expect(tables.restock_tracking.map((row) => [row.receipt, row.batch_id])).toEqual([["TEST1234", "b1"], ["TEST5678", "b1"]])
  })

  it("refuses a number that is taken, and says by which shipment", async () => {
    tables.restock_tracking = [receipt()]
    expect((await save("test1234", "b2")).error).toBe("TEST1234 is already on another shipment: CerviCloud Pillow 90, ordered Dec 8.")
    expect((await save("test1234")).error).toBe("TEST1234 is already on this shipment.")
    expect(tables.restock_tracking).toEqual([receipt()])
    expect(mocks.readTracking).not.toHaveBeenCalled()
  })

  it("takes a number only for a shipment on its way", async () => {
    expect((await save("TEST1234", "b3")).error).toBe("This shipment is already received.")
    expect((await save("TEST1234", "gone")).error).toBe("That shipment is gone. Refresh the page.")
    expect((await actions.saveReceipt(undefined as never)).success).toBe(false)
    expect(tables.restock_tracking).toEqual([])
  })

  it("says that a shipment ordered more than 180 days ago is not followed", async () => {
    Object.assign(tables.inventory_purchase_batches[0], { order_date: "2026-06-25" })
    expect((await save("TEST1234")).error).toBe("Tracking is only followed for 180 days after the order date, and this order is older.")
    expect(tables.restock_tracking).toEqual([])
    Object.assign(tables.inventory_purchase_batches[0], { order_date: "2026-06-26" })
    expect(await save("TEST1234")).toEqual({ success: true })
  })

  it("removes one number and leaves the rest of the shipment", async () => {
    tables.restock_tracking = [receipt(), receipt({ receipt: "TEST5678" })]
    tables.inventory_purchase_batches[0].forwarder_received_date = "2026-12-14"
    expect(await actions.removeReceipt("TEST1234")).toEqual({ success: true })
    expect(tables.restock_tracking.map((row) => row.receipt)).toEqual(["TEST5678"])
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBe("2026-12-14")
    expect((await actions.removeReceipt("%" as string)).success).toBe(false)
  })

  it("checks one shipment by hand, at most once a minute", async () => {
    tables.restock_tracking = [receipt(), receipt({ receipt: "TEST5678" }), receipt({ receipt: "TEST9999", batch_id: "b2" })]
    expect(await actions.checkTracking("b1")).toEqual({ success: true })
    expect(mocks.readTracking.mock.calls.map(([name]) => name)).toEqual(["TEST1234", "TEST5678"])

    vi.setSystemTime(new Date("2026-12-22T20:00:59Z"))
    expect(await actions.checkTracking("b1")).toEqual({ success: false, error: "This was checked less than a minute ago. Wait a moment, then try again." })
    expect(await actions.checkTracking("b2")).toEqual({ success: true })
    expect(mocks.readTracking).toHaveBeenCalledTimes(3)

    vi.setSystemTime(new Date("2026-12-22T20:01:01Z"))
    expect(await actions.checkTracking("b1")).toEqual({ success: true })
  })

  it("counts a failed check too, and says that it failed", async () => {
    tables.restock_tracking = [receipt({ china_on: "2026-12-14", checked_at: "2026-12-20T00:00:00Z" })]
    mocks.readTracking.mockResolvedValue(FAILED)
    expect(await actions.checkTracking("b1")).toEqual({ success: false, error: "Not everything could be read. The reason is beside the receipt number." })
    expect(tables.restock_tracking).toMatchObject([{ china_on: "2026-12-14", checked_at: "2026-12-20T00:00:00Z", problem: FAILED.problem }])
    expect((await actions.checkTracking("b1")).error).toMatch(/less than a minute/)
    expect(mocks.readTracking).toHaveBeenCalledTimes(1)
  })

  it("asks nobody for a shipment without a number, or one that is no longer followed", async () => {
    expect((await actions.checkTracking("b1")).error).toBe("Add a receipt number first.")
    tables.restock_tracking = [receipt({ batch_id: "b3" })]
    expect((await actions.checkTracking("b3")).error).toBe("This shipment is received, or older than 180 days, so it is not followed any more.")
    expect(mocks.readTracking).not.toHaveBeenCalled()
  })

  it("does not write a name to the log", async () => {
    mocks.readTracking.mockResolvedValue(FAILED)
    await save("TEST1234")
    expect(vi.mocked(console.error).mock.calls).toEqual([[`Forwarder tracking: TEST1234: ${FAILED.problem}`]])
  })
})
