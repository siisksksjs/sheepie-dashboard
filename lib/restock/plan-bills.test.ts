import { describe, expect, it } from "vitest"

import {
  BILLS_KEPT_SINCE, billAmounts, calculatedBill, billDates, billFreight, billGrowth, freightCheck, missingCosts, notUpdated, restAfter, withForwarder, withoutBill, type CostRow, type Goods,
} from "./plan-bills"
import type { Payment } from "./plan-money"

const row = (sku: string, values: Partial<CostRow> = {}): CostRow => ({
  sku, supplier_cost: null, packaging_cost: null, freight_category: null,
  box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null, box_varies: false, ships_inside: false, ...values,
})
const cervi = row("Cervi-001", {
  supplier_cost: 200_000, packaging_cost: 30_000, freight_category: "Umum",
  box_pieces: 10, box_length_cm: 50, box_width_cm: 40, box_height_cm: 40,
})
const costs = {
  rows: [cervi, row("Cervi-002", { ships_inside: true }), row("Bare", { packaging_cost: 0 })],
  rates: [{ forwarder: "Antara", category: "Umum", rate_per_m3: 3_500_000 }],
  names: { "Cervi-001": "CerviCloud Pillow", "Cervi-002": "CerviCloud Case" },
}
const items = (...list: [string, number][]) => list.map(([sku, quantity]) => ({ sku, quantity }))
const sea = (...list: [string, number][]) => ({ items: items(...list), shippingMode: "sea" as const })
const air = (...list: [string, number][]) => ({ items: items(...list), shippingMode: "air" as const })
const AIR = "Air freight is not calculated. Type the forwarder's bill"

describe("billAmounts", () => {
  it("gives the three parts of a shipment", () => {
    expect(billAmounts(sea(["Cervi-001", 90]), "Antara", costs)).toEqual({
      supplier: { amount: 18_000_000 }, packaging: { amount: 2_700_000 }, freight: { amount: 2_520_000 },
    })
  })

  it("says what is missing for each part, never part of an amount", () => {
    expect(billAmounts(sea(["Cervi-001", 90], ["Cervi-002", 20], ["Old", 1]), "Antara", costs)).toEqual({
      supplier: { amount: null, missing: ["CerviCloud Case has no supplier cost", "Old has no supplier cost"] },
      packaging: { amount: null, missing: ["CerviCloud Case has no packaging cost", "Old has no packaging cost"] },
      freight: { amount: null, missing: ["Old has no box size", "Old has no freight category"] },
    })
  })

  it("takes pillow cases along inside the pillow boxes", () => {
    expect(billAmounts(sea(["Cervi-001", 90], ["Cervi-002", 20]), "Antara", costs)).toMatchObject({
      packaging: { amount: null }, freight: { amount: 2_520_000 },
    })
    expect(billAmounts(sea(["Cervi-002", 20]), "Antara", costs).freight).toMatchObject({ amount: null })
  })

  it("keeps a cost of nothing apart from an unknown one", () => {
    expect(billAmounts(sea(["Bare", 5]), "Antara", costs).packaging).toEqual({ amount: 0 })
  })

  it("prices freight at the given forwarder, with the boxes really packed", () => {
    expect(billAmounts(sea(["Cervi-001", 90]), "MTE", costs).freight).toEqual({ amount: null, missing: ["MTE has no rate for Umum"] })
    const packed = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    expect(billAmounts(sea(["Cervi-001", 90]), "Antara", costs, packed).freight).toEqual({ amount: 2_800_000 })
  })
})

describe("air freight", () => {
  it("has no price here, and the other two bills are unchanged", () => {
    expect(billAmounts(air(["Cervi-001", 90]), "Antara", costs)).toEqual({
      supplier: { amount: 18_000_000 }, packaging: { amount: 2_700_000 }, freight: { amount: null, missing: [AIR] },
    })
  })

  it("is not priced from typed boxes either: the rates are for sea", () => {
    const packed = [{ skus: ["Cervi-001"], boxes: 10, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    expect(billAmounts(air(["Cervi-001", 90]), "Antara", costs, packed).freight).toEqual({ amount: null, missing: [AIR] })
  })

  it("is priced as sea when an old shipment does not say how it travels: too high a bill hides no money", () => {
    expect(billAmounts({ ...sea(["Cervi-001", 90]), shippingMode: null }, "Antara", costs).freight).toEqual({ amount: 2_520_000 })
  })
})

describe("billGrowth", () => {
  const all = (before: Goods, after: Goods) =>
    Object.fromEntries((["supplier", "packaging", "freight"] as const).map((kind) => [kind, billGrowth(kind, before, after, "Antara", costs)]))
  const none = { supplier: { amount: 0 }, packaging: { amount: 0 }, freight: { amount: 0 } }

  it("is what the new contents cost more than the old", () => {
    expect(all(sea(["Cervi-001", 90]), sea(["Cervi-001", 180]))).toEqual({
      supplier: { amount: 18_000_000 }, packaging: { amount: 2_700_000 }, freight: { amount: 2_520_000 },
    })
  })

  it("is nothing for the same or fewer pieces, in whatever lines", () => {
    expect(all(sea(["Cervi-001", 90]), sea(["Cervi-001", 82], ["Cervi-001", 8]))).toEqual(none)
    expect(all(sea(["Cervi-001", 180]), sea(["Cervi-001", 90]))).toEqual(none)
    expect(all(air(["Cervi-001", 180]), air(["Cervi-001", 90]))).toEqual(none)
    // Fewer of a product without a cost is nothing more to pay either.
    expect(all(sea(["Cervi-001", 90], ["Old", 5]), sea(["Cervi-001", 90]))).toEqual(none)
  })

  it("sets what was taken out against what was added", () => {
    expect(billGrowth("packaging", sea(["Cervi-001", 10], ["Bare", 5]), sea(["Cervi-001", 5], ["Bare", 500]), "Antara", costs)).toEqual({ amount: 0 })
  })

  it("does not need the cost of a product that stays as it was", () => {
    const grown = all(sea(["Cervi-001", 90], ["Cervi-002", 20]), sea(["Cervi-001", 180], ["Cervi-002", 20]))
    expect(grown).toEqual({ supplier: { amount: 18_000_000 }, packaging: { amount: 2_700_000 }, freight: { amount: 2_520_000 } })
  })

  it("says what is missing, never a part of the growth", () => {
    expect(all(sea(["Cervi-001", 90]), sea(["Cervi-001", 180], ["Old", 5]))).toEqual({
      supplier: { amount: null, missing: ["Old has no supplier cost"] }, packaging: { amount: null, missing: ["Old has no packaging cost"] },
      freight: { amount: null, missing: ["Old has no box size", "Old has no freight category"] },
    })
    expect(billGrowth("freight", air(["Cervi-001", 90]), air(["Cervi-001", 180]), "Antara", costs)).toEqual({ amount: null, missing: [AIR] })
  })

  it("does not know the freight of a shipment that goes another way", () => {
    for (const [before, after] of [[sea(["Cervi-001", 90]), air(["Cervi-001", 90])], [air(["Cervi-001", 90]), sea(["Cervi-001", 90])]]) {
      expect(billGrowth("freight", before, after, "Antara", costs)).toEqual({ amount: null, missing: [AIR] })
      expect(billGrowth("supplier", before, after, "Antara", costs)).toEqual({ amount: 0 })
    }
  })
})

describe("restAfter", () => {
  const estimate = { amount: 18_000_000, isEstimate: true, paidOn: null, expectedAmount: null, isDisputed: false }
  it("is what a payment leaves open, once it is more than 5% short", () => {
    expect(restAfter(estimate, 6_000_000, "2026-12-23")).toBe(12_000_000)
    expect(restAfter({ ...estimate, amount: 1_000 }, 950, "2026-12-23")).toBeNull()
    expect(restAfter({ ...estimate, amount: 1_000 }, 949, "2026-12-23")).toBe(51)
    expect(restAfter(estimate, 20_000_000, "2026-12-23")).toBeNull()
  })
  it("also for an estimate that was logged as paid, and for a bill that was still to pay", () => {
    expect(restAfter({ ...estimate, paidOn: "2026-12-22" }, 6_000_000, "2026-12-22")).toBe(12_000_000)
    expect(restAfter({ ...estimate, isEstimate: false }, 6_000_000, "2026-12-23")).toBe(12_000_000)
  })
  it("is up to the higher amount of a disputed bill, which is what the plan reserves", () => {
    const disputed = { ...estimate, isEstimate: false, isDisputed: true, amount: 6_000_000, expectedAmount: 2_520_000 }
    expect(restAfter(disputed, 2_000_000, "2026-12-23")).toBe(4_000_000)
    expect(restAfter({ ...disputed, amount: 2_520_000, expectedAmount: 6_000_000 }, 2_000_000, "2026-12-23")).toBe(4_000_000)
    expect(restAfter({ ...disputed, isDisputed: false }, 2_000_000, "2026-12-23")).toBe(4_000_000)
  })
  it("is nothing while the bill is unpaid, or when a paid one is corrected", () => {
    expect(restAfter(estimate, 6_000_000, null)).toBeNull()
    expect(restAfter({ ...estimate, isEstimate: false, paidOn: "2026-12-22" }, 6_000_000, "2026-12-22")).toBeNull()
    for (const amount of [NaN, 0]) expect(restAfter(estimate, amount, "2026-12-23")).toBeNull()
  })
})

describe("calculatedBill", () => {
  it("is what the costs known now give for a bill without an amount", () => {
    expect([calculatedBill("supplier", sea(["Cervi-001", 90]), "Antara", costs), calculatedBill("packaging", sea(["Cervi-001", 90]), "Antara", costs), calculatedBill("freight", sea(["Cervi-001", 90]), "Antara", costs)])
      .toEqual([18_000_000, 2_700_000, 2_520_000])
  })

  it("is empty when a part is not known, or it comes to nothing", () => {
    expect(calculatedBill("packaging", sea(["Cervi-001", 90], ["New-1", 1]), "Antara", costs)).toBeNull()
    expect(calculatedBill("freight", sea(["Cervi-001", 90]), "Nobody", costs)).toBeNull()
    expect(calculatedBill("freight", { ...sea(["Cervi-001", 90]), shippingMode: "air" }, "Antara", costs)).toBeNull()
    expect(calculatedBill("packaging", sea(), "Antara", costs)).toBeNull()
  })
})

describe("withoutBill", () => {
  const shipment = (batchId: string, arrivedOn: string | null = null, values = {}) =>
    ({ batchId, orderDate: "2026-11-10", arrivedOn, ...sea(["Cervi-001", 80]), ...values })
  const listed = (kind: "packaging" | "freight", shipments: ReturnType<typeof shipment>[], bills: { kind: Payment["kind"]; batchId: string }[] = []) =>
    withoutBill(kind, shipments, bills, "Antara", costs)
  const ids = (...args: Parameters<typeof listed>) => listed(...args).map(({ batchId }) => batchId)

  it("keeps a shipment after it is received, until its bill is recorded", () => {
    const received = shipment("cozy", "2026-12-28")
    const freight = { kind: "freight" as const, batchId: "cozy" }
    expect(listed("packaging", [received], [freight])).toEqual([
      { batchId: "cozy", orderDate: "2026-11-10", arrivedOn: "2026-12-28", items: received.items, shippingMode: "sea", missing: [] },
    ])
    expect(ids("packaging", [received], [freight, { kind: "packaging", batchId: "cozy" }])).toEqual([])
  })

  it("leaves out what landed before the plan kept bills: that was paid long ago", () => {
    expect(BILLS_KEPT_SINCE).toBe("2026-12-22")
    const shipments = [shipment("before", "2026-12-21"), shipment("first day", "2026-12-22"), shipment("on its way")]
    expect(ids("packaging", shipments)).toEqual(["first day", "on its way"])
    expect(ids("freight", shipments)).toEqual(["first day", "on its way"])
  })

  it("keeps one that landed before then but was marked received only later", () => {
    const shipments = [
      shipment("late", "2026-12-20", { receivedOn: "2026-12-22" }), shipment("known", "2026-12-20", { receivedOn: "2026-12-21" }),
      // From before the day it was marked was stored.
      shipment("old", "2026-12-20", { receivedOn: null }),
    ]
    expect(ids("packaging", shipments)).toEqual(["late"])
    expect(ids("freight", shipments)).toEqual(["late"])
  })

  it("says what is missing, and asks for no bill that is known to be nothing", () => {
    expect(listed("packaging", [shipment("a", null, sea(["Cervi-002", 5])), shipment("b", null, sea(["Bare", 5]))])).toMatchObject([
      { batchId: "a", missing: ["CerviCloud Case has no packaging cost"] },
    ])
    expect(listed("freight", [shipment("a", null, { shippingMode: "air" })])).toMatchObject([{ missing: [AIR] }])
  })
})

describe("billDates", () => {
  const days = { lead_days: 41, packaging_days: 25, freight_days: 0 }

  it("puts packaging some days after the order and freight on landing", () => {
    expect(billDates("2026-12-24", days, "2026-12-24")).toEqual({ packaging: "2027-01-18", freight: "2027-02-03" })
    expect(billDates("2026-12-24", { ...days, freight_days: 7 }, "2026-12-24").freight).toBe("2027-02-10")
  })

  it("asks for packaging no later than landing", () => {
    expect(billDates("2026-12-24", { ...days, packaging_days: 60 }, "2026-12-24").packaging).toBe("2027-02-03")
  })

  it("expects a late shipment a week from today", () => {
    expect(billDates("2026-10-01", days, "2026-12-22")).toEqual({ packaging: "2026-10-26", freight: "2026-12-29" })
  })
})

it("takes the real arrival once a shipment is received", () => {
  const days = { lead_days: 41, packaging_days: 25, freight_days: 7 }
  expect(billDates("2026-11-10", days, "2027-01-10", "2026-12-28")).toEqual({ packaging: "2026-12-05", freight: "2027-01-04" })
  expect(billDates("2026-12-20", days, "2027-01-10", "2026-12-28").packaging).toBe("2026-12-28")
})

describe("notUpdated", () => {
  const bill = (values: Partial<Payment> = {}): Payment => ({
    id: "p", batchId: "b", kind: "packaging", invoice: null, amount: 2_700_000, dueOn: "2027-01-17", paidOn: null, inBalanceAt: null,
    expenseRef: null, pocketTick: null, isEstimate: true, note: null, forwarder: null, expectedAmount: null, isDisputed: false, boxes: null, ...values,
  })
  const why = (payment: Payment, ...list: [string, number][]) => notUpdated(payment, sea(...list), "Antara", costs, "manual")

  it("says what an estimate could not be worked out from", () => {
    expect(why(bill(), ["Cervi-001", 90], ["Cervi-002", 20])).toEqual({ missing: ["CerviCloud Case has no packaging cost"] })
    expect(why(bill({ kind: "supplier" }), ["Cervi-002", 20])).toEqual({ missing: ["CerviCloud Case has no supplier cost"] })
  })

  it("asks to check a supplier estimate already paid: new costs are for the next order", () => {
    const paid = (amount: number) => bill({ kind: "supplier", paidOn: "2026-12-23", amount })
    expect(why(paid(17_000_000), ["Cervi-001", 90])).toEqual({ checkPaid: true })
    expect(why(paid(17_000_000), ["Cervi-002", 20])).toEqual({ checkPaid: true })
    expect(why(paid(18_000_000), ["Cervi-001", 90])).toBeNull()
  })

  it("does not take a sea estimate for right once the shipment goes by air", () => {
    const freight = bill({ kind: "freight", amount: 2_520_000, forwarder: "Antara" })
    expect(notUpdated(freight, air(["Cervi-001", 90]), "Antara", costs, "manual")).toEqual({ missing: [AIR] })
    expect(notUpdated(bill(), air(["Cervi-001", 90]), "Antara", costs, "manual")).toBeNull()
  })

  it("uses the bill's own forwarder", () => {
    expect(why(bill({ kind: "freight", amount: 2_520_000, forwarder: "MTE" }), ["Cervi-001", 90])).toEqual({ missing: ["MTE has no rate for Umum"] })
  })

  it("does not hold an estimate with packed boxes against a newer price", () => {
    const packed = bill({
      kind: "freight", forwarder: "Antara", amount: 200_000, expectedAmount: 200_000, boxes: [{ skus: ["Cervi-001"], boxes: 1, lengthCm: 50, widthCm: 40, heightCm: 40 }],
    })
    expect(why(packed, ["Cervi-001", 10])).toBeNull()
    expect(why({ ...packed, forwarder: "MTE" }, ["Cervi-001", 10])).toBeNull()
    // Never calculated: then it does say why.
    expect(why({ ...packed, forwarder: "MTE", expectedAmount: null }, ["Cervi-001", 10])).toEqual({ missing: ["MTE has no rate for Umum"] })
    // Cleared boxes are none.
    expect(why({ ...packed, boxes: [] }, ["Cervi-001", 10])).toEqual({ now: 280_000 })
  })

  it("still warns when the cost is known by now, but the amount is lower", () => {
    expect(why(bill(), ["Cervi-001", 100])).toEqual({ now: 3_000_000 })
    // Rp 1,000 is only rounding, however large the bill is. An amount that is too high hides no bill.
    expect(why(bill({ amount: 2_699_000 }), ["Cervi-001", 90])).toBeNull()
    expect(why(bill({ amount: 2_698_999 }), ["Cervi-001", 90])).toEqual({ now: 2_700_000 })
    expect(why(bill(), ["Cervi-001", 80])).toBeNull()
  })

  it.each<[string, Partial<Payment>]>([
    ["typed", { isEstimate: false }], ["paid", { paidOn: "2026-12-20" }], ["another payment", { kind: "other" }],
    ["disputed", { kind: "freight", isDisputed: true }], ["in the balance", { kind: "supplier", paidOn: "2026-12-20", inBalanceAt: "2026-12-21T00:00:00Z" }],
  ])("leaves out one that is %s: its amount stays anyway", (_, values) => {
    expect(why(bill(values), ["Cervi-002", 20])).toBeNull()
  })

  it("asks to check a paid one until the balance in use shows it", () => {
    const paid = bill({ kind: "supplier", paidOn: "2026-12-20", amount: 1 })
    const of = (values: Partial<Payment>) => notUpdated({ ...paid, ...values }, sea(["Cervi-001", 90]), "Antara", costs, "pocket")
    expect(of({ inBalanceAt: "2026-12-21T00:00:00Z" })).toEqual({ checkPaid: true })
    expect(of({ expenseRef: "2026-12-20|Inventory" })).toBeNull()
  })
})

describe("missingCosts", () => {
  it("names everything a product lacks, the forwarder's price included", () => {
    expect(missingCosts(cervi, costs, "Antara")).toEqual([])
    expect(missingCosts(cervi, { ...costs, rates: [] }, "Antara")).toEqual(["Antara has no rate for Umum"])
    expect(missingCosts(row("Cervi-002", { ships_inside: true }), costs, "Antara")).toEqual([
      "CerviCloud Case has no supplier cost", "CerviCloud Case has no packaging cost",
      "CerviCloud Case has no box size", "CerviCloud Case has no freight category",
    ])
  })
})

describe("freightCheck", () => {
  const bill = (values: Partial<Payment> = {}): Payment => ({
    id: "p", batchId: "b", kind: "freight", invoice: null, amount: 2_920_000, dueOn: "2027-01-17", paidOn: null, inBalanceAt: null,
    expenseRef: null, pocketTick: null, isEstimate: false, note: null, forwarder: "Antara", expectedAmount: 2_520_000, isDisputed: false, boxes: null, ...values,
  })
  const goods = sea(["Cervi-001", 90])

  it("puts what was calculated beside what is billed", () => {
    expect(freightCheck(bill(), goods, "Antara", costs)).toEqual({ forwarder: "Antara", calculated: 2_520_000, billed: 2_920_000, gap: 400_000, unknown: [] })
    expect(freightCheck(bill({ amount: 2_600_000 }), goods, "Antara", costs).gap).toBeNull()
  })

  it("has no bill yet for an estimate", () => {
    expect(freightCheck(bill({ isEstimate: true }), goods, "Antara", costs)).toMatchObject({ calculated: 2_520_000, billed: null, gap: null })
  })

  it("says why there is nothing to compare with, and never compares with 0", () => {
    const unknown = freightCheck(bill({ expectedAmount: null }), sea(["Old", 1]), "Antara", costs)
    expect(unknown).toMatchObject({ calculated: null, gap: null, unknown: ["Old has no box size", "Old has no freight category"] })
  })

  it("does not hold an air bill against a sea price", () => {
    expect(freightCheck(bill(), air(["Cervi-001", 90]), "Antara", costs)).toMatchObject({ calculated: null, billed: 2_920_000, gap: null, unknown: [AIR] })
  })

  it("keeps the old calculation, and says so, when it can no longer be repeated", () => {
    expect(freightCheck(bill(), goods, "Antara", { ...costs, rates: [] })).toMatchObject({
      calculated: 2_520_000, gap: 400_000, unknown: ["Antara has no rate for Umum"],
    })
  })

  it("does not promise a calculation for one of several bills of a shipment", () => {
    expect(freightCheck(bill({ expectedAmount: null }), goods, "Antara", costs, true)).toMatchObject({
      calculated: null, gap: null, unknown: ["This shipment has more than one freight bill"],
    })
  })

  it("compares a bill of no shipment with the amount it came with", () => {
    expect(freightCheck(bill({ batchId: null, forwarder: null }), undefined, "MTE", costs)).toEqual({
      forwarder: "MTE", calculated: 2_520_000, billed: 2_920_000, gap: 400_000, unknown: [],
    })
  })
})

describe("withForwarder", () => {
  const estimate = { amount: 5_000, isEstimate: true, isDisputed: false }
  it("gives an estimate the new amount, but keeps the old one set aside when the new one is not known", () => {
    expect(withForwarder(estimate, 4_000)).toEqual({ amount: 4_000, expectedAmount: 4_000 })
    expect(withForwarder(estimate, null)).toEqual({ amount: 5_000, expectedAmount: null })
  })

  it.each([{ isEstimate: false }, { isEstimate: false, isDisputed: true }, { isDisputed: true }])("keeps the billed amount with %j", (values) => {
    expect(withForwarder({ ...estimate, ...values }, 4_000)).toEqual({ amount: 5_000, expectedAmount: 4_000 })
    expect(withForwarder({ ...estimate, ...values }, null)).toEqual({ amount: 5_000, expectedAmount: null })
  })
})

describe("billFreight", () => {
  it("never gives 0 for a shipment without pieces", () => {
    expect(billFreight({ boxes: null }, { items: [], shippingMode: "sea" }, "Antara", costs, false)).toEqual({
      amount: null, missing: ["The shipment has no pieces"],
    })
  })
})
