import { describe, expect, it } from "vitest"

import { billList, billStatus, billsNeedLook, billTitle, billTotalsText, goodsText, joinWork, rowStatus, uncountedText, unpaidFreight, withWork, type Work } from "./bill-rows"
import type { Payment } from "./plan-money"
import type { RestockPlanData } from "./plan-query"

const TODAY = "2026-12-22"
const NAMES = {
  "Calmi-001": "CalmiCloud Earplug White", "Calmi-002": "CalmiCloud Earplug Blue", "Cervi-001": "CerviCloud Pillow", "Cervi-002": "CerviCloud Case",
  "Cervi-003": "CerviCloud Pillow Case", "Lumi-001": "Lumi Sleep Mask \u00b7 Blue", "Lumi-002": "Lumi Sleep Mask \u00b7 Apricot",
}
const freight = (values: Partial<Payment> = {}) => ({
  id: "p1", batchId: null, kind: "freight", invoice: null, amount: 3_000_000, dueOn: "2027-01-10", paidOn: null, inBalanceAt: null, expenseRef: null, pocketTick: null,
  isEstimate: false, note: null, forwarder: "Antara", expectedAmount: 3_000_000, isDisputed: false, boxes: null, ...values,
}) as Payment
const withBills = (payments: Payment[], over: Partial<RestockPlanData> = {}) => ({
  payments, recentlyInBalance: [], notUpdated: {}, shipmentsWithoutSupplierPayment: [], shipmentsWithoutPackaging: [], shipmentsWithoutFreight: [], shipments: {},
  settings: { default_forwarder: "Antara" }, balance: { source: "pocket", amount: 1, expensesThrough: "2026-12-20" }, ...over,
}) as unknown as RestockPlanData

describe("goodsText", () => {
  const text = (...items: [string, number][]) => goodsText(items.map(([sku, quantity]) => ({ sku, quantity })), NAMES)

  it("says the name of a product in two colours once", () => {
    expect(text(["Calmi-002", 300], ["Calmi-001", 300])).toBe("CalmiCloud Earplug Blue 300 and White 300")
    expect(text(["Lumi-001", 1_200], ["Lumi-002", 80])).toBe("Lumi Sleep Mask \u00b7 Blue 1.200 and Apricot 80")
  })

  it("keeps every other name whole", () => {
    expect(text(["Cervi-001", 90], ["Cervi-002", 20])).toBe("CerviCloud Pillow 90, CerviCloud Case 20")
    expect(text(["Cervi-001", 90], ["Cervi-003", 20])).toBe("CerviCloud Pillow 90, CerviCloud Pillow Case 20")
    expect(text(["Cervi-001", 90], ["Calmi-002", 300], ["Calmi-001", 75], ["New-1", 5])).toBe(
      "CerviCloud Pillow 90, CalmiCloud Earplug Blue 300 and White 75, New-1 5",
    )
    // The same product twice.
    expect(text(["Calmi-001", 1], ["Calmi-001", 2])).toBe("CalmiCloud Earplug White 1, CalmiCloud Earplug White 2")
  })
})

describe("billTitle", () => {
  const goods = { items: [{ sku: "Cervi-001", quantity: 89 }] }
  it("says what it is for, and the goods", () => {
    expect(billTitle(freight(), goods, NAMES)).toBe("Freight, CerviCloud Pillow 89")
    expect(billTitle(freight({ kind: "packaging" }), goods, NAMES)).toBe("Local packaging, CerviCloud Pillow 89")
    expect(billTitle(freight({ kind: "supplier" }), goods, NAMES)).toBe("Supplier bill, CerviCloud Pillow 89")
    expect(billTitle(freight({ note: "Old one" }), undefined, NAMES)).toBe("Freight, Old one")
  })

  it("takes a bill of no kind by its note", () => {
    const other = (note: string | null, of?: typeof goods) => billTitle(freight({ kind: "other", note }), of, NAMES)
    expect(other("Boxes")).toBe("Boxes")
    expect(other("Boxes", goods)).toBe("Boxes, CerviCloud Pillow 89")
    expect(other(null)).toBe("Other bill")
    // This note names the goods already.
    expect(other("Rest of the freight for CerviCloud Pillow 89, ordered Sep 5", goods)).toBe("Rest of the freight for CerviCloud Pillow 89, ordered Sep 5")
  })
})

describe("billStatus", () => {
  const status = (values: Partial<Payment>, over: Partial<RestockPlanData> = {}) => billStatus(freight(values), withBills([], over), TODAY)
  const notUpdated = { notUpdated: { p1: { now: 5 } } } as unknown as Partial<RestockPlanData>

  it("gives only the most urgent of all that is true", () => {
    // Each one also has everything that comes after it.
    const gap = { amount: 5_000_000 }
    expect(status({ isEstimate: true })?.text).toBe("Estimate")
    expect(status({ ...gap })?.text).toBe("Billed Rp 2.0M more than calculated")
    expect(status({ ...gap, isDisputed: true })?.text).toBe("Waiting for a corrected invoice")
    expect(status({ ...gap, isDisputed: true }, notUpdated)?.text).toBe("Amount not up to date")
    expect(status({ ...gap, isDisputed: true, boxes: [] }, notUpdated)?.text).toBe("Type the boxes again")
    expect(status({ ...gap, paidOn: "2026-12-10", boxes: [] }, notUpdated)?.text).toBe("May be counted twice")
  })

  it("says nothing of a bill that is as it should be", () => {
    expect(status({})).toBeNull()
    expect(status({ paidOn: "2026-12-21" })).toBeNull()
    expect(status({ kind: "supplier", expectedAmount: null })).toBeNull()
  })

  it("tells a paid estimate apart, and one that he set by hand", () => {
    expect(status({ paidOn: "2026-12-21", isEstimate: true }, { notUpdated: { p1: { checkPaid: true } } })?.text).toBe("Check the amount")
    expect(status({ paidOn: "2026-12-10", pocketTick: false })).toMatchObject({ text: "Set by hand", needsLook: false })
    // His word is about finance's balance only.
    expect(status({ paidOn: "2026-12-10", pocketTick: false }, { balance: { source: "manual", amount: 1, asOf: TODAY } })).toBeNull()
  })
})

describe("rowStatus", () => {
  const estimate = { text: "Estimate", tone: "plain" } as const
  const work = (values: Partial<{ error: boolean; saving: boolean; unsaved: boolean }>) => ({ error: false, saving: false, unsaved: false, ...values })

  it("puts what he did in the row before what is known of it", () => {
    expect(rowStatus([], estimate)).toEqual(estimate)
    expect(rowStatus([work({})], null)).toBeNull()
    expect(rowStatus([work({ unsaved: true })], estimate)).toEqual({ text: "Not saved yet", tone: "warn" })
    expect(rowStatus([work({ unsaved: true }), work({ saving: true })], estimate)?.text).toBe("Saving\u2026")
    expect(rowStatus([work({ saving: true }), work({ error: true, unsaved: true })], estimate)).toEqual({ text: "Could not be saved", tone: "bad" })
  })
})

describe("billList", () => {
  it("puts what is due first, by date, and what is paid by itself", () => {
    const bills = [
      freight({ id: "later", dueOn: "2027-01-10" }), freight({ id: "paid", dueOn: "2026-12-01", paidOn: "2026-12-19" }), freight({ id: "now", dueOn: TODAY }),
      freight({ id: "overdue", dueOn: "2026-12-05" }), freight({ id: "paid last", dueOn: "2026-12-30", paidOn: "2026-12-21" }),
    ]
    const { unpaid, paid } = billList(bills)
    expect([unpaid.map(({ id }) => id), paid.map(({ id }) => id)]).toEqual([["overdue", "now", "later"], ["paid last", "paid"]])
  })
})

describe("billTotalsText", () => {
  it("adds up what is due and what each forwarder is owed", () => {
    const bills = [
      freight({ dueOn: TODAY, amount: 5_000_000, expectedAmount: 6_000_000, isDisputed: true }), freight({ forwarder: null, amount: 400_000 }),
      freight({ kind: "packaging", amount: 1_100_000, forwarder: null }), freight({ paidOn: TODAY, amount: 9_000_000 }),
    ]
    expect(billTotalsText(withBills(bills), TODAY)).toBe("Due now Rp 6.0M \u00b7 Due later Rp 1.5M \u00b7 Unpaid freight: Antara Rp 6.0M, forwarder not known Rp 400K")
  })

  it("leaves out what there is none of", () => {
    expect(billTotalsText(withBills([freight({ kind: "packaging", amount: 1_100_000 })]), TODAY)).toBe("Nothing due now \u00b7 Due later Rp 1.1M")
    expect(billTotalsText(withBills([freight({ dueOn: TODAY })]), TODAY)).toBe("Due now Rp 3.0M \u00b7 Unpaid freight: Antara Rp 3.0M")
    expect(billTotalsText(withBills([freight({ paidOn: TODAY })]), TODAY)).toBeNull()
  })
})

describe("unpaidFreight", () => {
  const rest = freight({ id: "r1", kind: "other", batchId: "b1", forwarder: null, amount: 150_000, isEstimate: true, expectedAmount: null, note: "Rest of the freight for CalmiCloud Earplug White 300, ordered Dec 4" })
  const paid = freight({ id: "p2", batchId: "b1", amount: 100_000, paidOn: TODAY })

  it("counts the rest of a freight bill that was paid in part, for the same forwarder", () => {
    const total = { forwarder: "Antara", amount: 150_000, count: 1, disputed: 0, estimates: 1 }
    expect(unpaidFreight(withBills([rest, paid]))).toEqual([total])
    // Also once the balance shows the part that was paid.
    expect(unpaidFreight(withBills([rest], { recentlyInBalance: [paid] }))).toEqual([total])
    expect(unpaidFreight(withBills([rest, paid, freight({ batchId: "b2" })]))).toEqual([{ ...total, amount: 3_150_000, count: 2 }])
    expect(billTotalsText(withBills([rest, paid]), TODAY)).toBe("Nothing due now \u00b7 Due later Rp 150K \u00b7 Unpaid freight: Antara Rp 150K")
  })

  it("does not guess the forwarder", () => {
    expect(unpaidFreight(withBills([rest, freight({ batchId: "b2", paidOn: TODAY })]))).toMatchObject([{ forwarder: null, amount: 150_000 }])
  })

  it("leaves out a rest that is paid, and those of other bills", () => {
    const other = { ...rest, note: "Rest of the local packaging for CalmiCloud Earplug White 300, ordered Dec 4" }
    expect(unpaidFreight(withBills([{ ...rest, paidOn: TODAY }, other, { ...rest, note: "Photo shoot" }, paid]))).toEqual([])
  })
})

describe("the bills that the totals leave out", () => {
  const without = (supplier: number, packaging: number, forFreight: number) => uncountedText({
    shipmentsWithoutSupplierPayment: Array(supplier), shipmentsWithoutPackaging: Array(packaging), shipmentsWithoutFreight: Array(forFreight),
  })

  it("counts every kind", () => {
    expect(without(1, 1, 1)).toBe("3 bills without an amount")
    expect([without(1, 0, 0), without(0, 1, 0), without(0, 0, 1)]).toEqual(Array(3).fill("1 bill without an amount"))
    expect(without(0, 0, 0)).toBeNull()
  })
})

describe("the work in the parts of a row", () => {
  const work = (values: Partial<Work> = {}): Work => ({ error: false, saving: false, unsaved: false, ...values })

  it("keeps a part only while something goes on in it", () => {
    const typed = withWork({}, "form", work({ unsaved: true }))
    expect(typed).toEqual({ form: work({ unsaved: true }) })
    expect(withWork(typed, "form", work({ error: true }))).toEqual({ form: work({ error: true }) })
    expect(withWork(typed, "form", work())).toEqual({})
    expect(withWork(typed, "form", null)).toEqual({})
  })

  it("changes nothing for a part that was idle and still is", () => {
    const parts = { form: work({ saving: true }) }
    expect(withWork(parts, "tick", work())).toBe(parts)
    expect(withWork(parts, "tick", null)).toBe(parts)
  })

  it("is all of it together for the fold around the row", () => {
    expect(joinWork([])).toEqual(work())
    expect(joinWork([work({ unsaved: true }), work({ error: true })])).toEqual(work({ unsaved: true, error: true }))
  })
})

describe("billsNeedLook", () => {
  const paid = (values: Partial<Payment> = {}) => ({ id: "p1", paidOn: "2026-12-10", inBalanceAt: null, expenseRef: null, pocketTick: null, ...values }) as Payment
  const plan = (payments: Payment[], over: Partial<RestockPlanData> = {}) => ({
    payments, recentlyInBalance: [], notUpdated: {}, shipmentsWithoutSupplierPayment: [], shipmentsWithoutPackaging: [], shipmentsWithoutFreight: [],
    balance: { source: "pocket", amount: 1, expensesThrough: "2026-12-20" }, ...over,
  }) as unknown as RestockPlanData

  it("sees a bill that would be taken off twice", () => {
    expect(billsNeedLook(plan([paid()]), TODAY)).toBe(true)
    expect(billsNeedLook(plan([paid({ expenseRef: "2026-12-10|Shipping" }), paid({ paidOn: "2026-12-21" }), paid({ paidOn: null })]), TODAY)).toBe(false)
    // Only finance's balance is compared with its expenses.
    expect(billsNeedLook(plan([paid()], { balance: { source: "manual", amount: 1, asOf: TODAY } }), TODAY)).toBe(false)
  })

  it("sees an amount that is not up to date, and a bill without one", () => {
    expect(billsNeedLook(plan([]), TODAY)).toBe(false)
    expect(billsNeedLook(plan([paid({ paidOn: null })], { notUpdated: { p1: { now: 5 } } as unknown as RestockPlanData["notUpdated"] }), TODAY)).toBe(true)
    expect(billsNeedLook(plan([], { shipmentsWithoutFreight: [{}] as RestockPlanData["shipmentsWithoutFreight"] }), TODAY)).toBe(true)
  })

  it("sees a freight bill that is not what it should be, until he asked for a new invoice", () => {
    const freight = (values: Partial<Payment>) => plan(
      [paid({ paidOn: null, kind: "freight", batchId: null, forwarder: "Antara", isEstimate: false, isDisputed: false, amount: 5_000_000, expectedAmount: 3_000_000, boxes: null, ...values })],
      { shipments: {}, settings: { default_forwarder: "Antara" } as RestockPlanData["settings"] },
    )
    expect(billsNeedLook(freight({}), TODAY)).toBe(true)
    expect(billsNeedLook(freight({ isDisputed: true }), TODAY)).toBe(false)
    expect(billsNeedLook(freight({ amount: 3_000_000 }), TODAY)).toBe(false)
    // The boxes no longer fit what is in the shipment.
    expect(billsNeedLook(freight({ amount: 3_000_000, boxes: [] }), TODAY)).toBe(true)
    expect(billsNeedLook(freight({ isDisputed: true, boxes: [] }), TODAY)).toBe(true)
  })
})
