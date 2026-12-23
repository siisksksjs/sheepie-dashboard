import { describe, expect, it } from "vitest"

import { addDays } from "@/lib/grow/dates"

import { lastCountedDate, planRestock, shortfall, type PlanInput, type PlanResult } from "./plan"
import { sampleShop } from "./plan-fixture"
import type { NotUpdated } from "./plan-bills"
import type { Payment } from "./plan-money"
import { addNotice, billsNow, freightBill, needsNextYearHolidays, openedOrderDate, orderShortfall, readFreightBill, settleQuantity, shownMonths, shownStockouts, staleCosts, startingMode, typedFreight, typedQuantity, uncountedBills } from "./plan-view"

const TODAY = "2026-12-22"

it("starts an order on sea when nothing else is chosen: air has no freight estimate", () => {
  expect([startingMode(null), startingMode(undefined), startingMode("air"), startingMode("sea")]).toEqual(["sea", "sea", "air", "sea"])
})

describe("typedFreight", () => {
  const product = { sku: "Cervi-001", name: "CerviCloud Pillow", category: null, box: null, boxVaries: false, shipsInside: false }
  const rates = [{ forwarder: "Antara", category: "Umum", ratePerM3: 3_500_000 }]
  const form = { category: "umum", boxPieces: "10", boxLength: "50", boxWidth: "40", boxHeight: "40,0", boxVaries: false }

  it("prices the box as it is typed", () => {
    expect(typedFreight(form, product, "Antara", rates)).toEqual({ perPiece: expect.closeTo(28_000, 6), missing: null })
  })

  it.each([
    [{ boxHeight: "" }, "no box size"], [{ boxPieces: "0" }, "no box size"], [{ category: "" }, "no freight category"],
    [{ category: "Liquid" }, "Antara has no rate for Liquid"], [{ category: null, boxLength: "x" }, "no box size, no freight category"],
  ])("says what %j still lacks, never 0", (change, missing) => {
    expect(typedFreight({ ...form, ...change }, product, "Antara", rates)).toEqual({ perPiece: null, missing })
  })
})

describe("shownMonths", () => {
  const input = sampleShop(30_000_000)
  const result = planRestock(input)
  const months = shownMonths(input, result)
  const events = months.flatMap((month) => month.events)

  it("keeps whole months only, four at most", () => {
    // The plan ends on 21 April.
    expect(months.map(({ month }) => month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"])
    const from = (today: string) => {
      const empty: PlanInput = { ...input, today, products: [], transfers: [], payments: [], closures: [] }
      return shownMonths(empty, planRestock(empty)).map(({ month }) => month)
    }
    expect(from("2027-01-01")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"])
    // Day 120 is 31 May: that month is whole, but it is the fifth.
    expect(from("2027-01-31")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"])
    // Day 120 is 29 June, then 30 June.
    expect(from("2027-03-01")).toEqual(["2027-03", "2027-04", "2027-05"])
    expect(from("2027-03-02")).toEqual(["2027-03", "2027-04", "2027-05", "2027-06"])
  })

  it("puts orders, landings, bills and closures on their days", () => {
    const orders = events.flatMap((e) => (e.type === "order" ? [[e.date, result.orders[e.index].sku, e.lastBefore]] : []))
    expect(orders).toEqual([
      ["2026-12-22", "Cervi-001", null],
      ["2027-01-04", "Lumi-002", null],
      ["2027-01-20", "Lumi-002", "Chinese New Year"],
      ["2027-02-22", "Cervi-001", null],
      ["2027-03-01", "Lumi-001", null],
      ["2027-03-15", "Calmi", null],
    ])
    expect(events.filter((e) => e.type === "delivery")).toEqual([
      { type: "delivery", date: "2027-01-12", items: [{ sku: "Calmi", quantity: 600 }], freightAmount: null },
      { type: "delivery", date: "2027-01-22", items: [{ sku: "Lumi-001", quantity: 240 }], freightAmount: null },
      { type: "delivery", date: "2027-02-01", items: [{ sku: "Cervi-001", quantity: 90 }], freightAmount: 2_520_000 },
      { type: "delivery", date: "2027-02-14", items: [{ sku: "Lumi-002", quantity: 80 }], freightAmount: 480_000 },
      { type: "delivery", date: "2027-03-02", items: [{ sku: "Lumi-002", quantity: 160 }], freightAmount: 960_000 },
    ])
    expect(events.filter((e) => e.type === "cost")).toEqual([
      { type: "cost", date: "2027-02-01", part: "packaging", items: [{ sku: "Cervi-001", quantity: 90 }], amount: 2_700_000 },
      { type: "cost", date: "2027-02-14", part: "packaging", items: [{ sku: "Lumi-002", quantity: 80 }], amount: 480_000 },
      { type: "cost", date: "2027-03-02", part: "packaging", items: [{ sku: "Lumi-002", quantity: 160 }], amount: 960_000 },
    ])
    // Today's are at the top of the card.
    expect(events.filter((e) => e.type === "bills")).toEqual([
      { type: "bills", date: "2026-12-29", amount: 1_000_000 },
      { type: "bills", date: "2027-01-12", amount: 2_000_000 },
      { type: "bills", date: "2027-01-22", amount: 2_000_000 },
    ])
    expect(events.flatMap((e) => (e.type === "closure" ? [e.closure.name] : []))).toEqual(["Chinese New Year", "Lebaran"])
    for (const month of months) {
      expect(month.events.map((e) => e.date)).toEqual(month.events.map((e) => e.date).sort())
    }
  })

  it("keeps a late shipment apart, because its day is a guess", () => {
    const incoming = [{ date: "2026-12-29", quantity: 600, late: true }, { date: "2026-12-29", quantity: 75, late: false }]
    const late: PlanInput = { ...input, products: input.products.map((p) => (p.sku === "Calmi" ? { ...p, incoming } : { ...p, incoming: [] })) }
    const landing = shownMonths(late, planRestock({ ...late, balance: 0 })).flatMap((month) => month.events).filter((e) => e.type === "delivery")
    expect(landing.filter(({ date }) => date === "2026-12-29")).toEqual([
      { type: "delivery", date: "2026-12-29", items: [{ sku: "Calmi", quantity: 600 }], freightAmount: null, isGuess: true },
      { type: "delivery", date: "2026-12-29", items: [{ sku: "Calmi", quantity: 75 }], freightAmount: null },
    ])
  })

  it("lands goods that are due today tomorrow, as the timeline does", () => {
    const due: PlanInput = { ...input, products: [{ ...input.products[3], incoming: [{ date: TODAY, quantity: 75 }] }] }
    const landing = shownMonths(due, planRestock({ ...due, balance: 0 })).flatMap((month) => month.events).find((e) => e.type === "delivery")
    expect(landing?.date).toBe("2026-12-23")
  })

  it("puts packaging and freight on their own days when they are not paid on landing", () => {
    const split = { ...input, packagingDays: 25, freightDays: 5 }
    const plan = planRestock(split)
    const shown = shownMonths(split, plan).flatMap((month) => month.events)
    const { packagingOn, freightOn, arrivesOn, packagingAmount, freightAmount } = plan.orders[0]
    const items = [{ sku: "Cervi-001", quantity: 90 }]
    expect([packagingOn, arrivesOn, freightOn]).toEqual(["2027-01-16", "2027-02-01", "2027-02-06"])
    expect(shown).toContainEqual({ type: "cost", date: packagingOn, part: "packaging", items, amount: packagingAmount })
    expect(shown).toContainEqual({ type: "delivery", date: arrivesOn, items, freightAmount: null })
    expect(shown).toContainEqual({ type: "cost", date: freightOn, part: "freight", items, amount: freightAmount })
  })

  it("shows a closure that has already begun, not one that is over", () => {
    const closure = { ...input.closures[0], name: "Now", start: "2026-12-01", end: TODAY }
    const over = { ...closure, name: "Over", start: "2026-12-01", end: "2026-12-21" }
    const [first] = shownMonths({ ...input, closures: [closure, over] }, result)
    expect(first.events.flatMap((e) => (e.type === "closure" ? [e.closure.name] : []))).toEqual(["Now"])
  })
})

describe("what the month list leaves to the top of the card", () => {
  const input = sampleShop(30_000_000)
  const dueOf = (from: PlanInput) =>
    shownMonths(from, planRestock(from)).flatMap((month) => month.events).filter((e) => e.type === "due")

  it("is one line in the current month, for everything dated today", () => {
    expect(dueOf(input)).toEqual([{ type: "due", date: TODAY, amount: 10_000_000 }])
    const two = { ...input, payments: [...input.payments, { date: TODAY, amount: 500_000 }] }
    expect(dueOf(two)).toEqual([{ type: "due", date: TODAY, amount: 10_500_000 }])
    expect(dueOf({ ...input, payments: input.payments.filter(({ date }) => date > TODAY) })).toEqual([])
  })

  it.each([[999, 0], [25, 0], [25, 40]])("makes the lines add up to what each month has to pay (%d, %d)", (packagingDays, freightDays) => {
    const split = { ...input, packagingDays, freightDays }
    const result = planRestock(split)
    for (const { month, toPay, events } of shownMonths(split, result)) {
      const listed = events.reduce((sum, event) => {
        if (event.type === "due" || event.type === "bills" || event.type === "cost") return sum + event.amount
        if (event.type === "delivery") return sum + (event.freightAmount ?? 0)
        return event.type === "order" ? sum + result.orders[event.index].supplierAmount : sum
      }, 0)
      expect([month, Math.round(listed)]).toEqual([month, Math.round(toPay)])
    }
  })
})

const bill = (values: Partial<Payment>) =>
  ({ batchId: "b1", kind: "freight", amount: 5_220_000, paidOn: null, invoice: null, isEstimate: true, ...values }) as Payment

describe("freightBill", () => {
  const plan = (payments: Payment[], missing: string[] = [], notUpdated: Record<string, NotUpdated> = {}) => ({
    payments, notUpdated,
    shipmentsWithoutFreight: missing.map((batchId) => ({ batchId, orderDate: TODAY, arrivedOn: null, shippingMode: null, items: [], missing: [] })),
  })

  it("says nothing without a plan", () => {
    expect(freightBill(null, "b1")).toEqual({ state: "unknown" })
    expect(freightBill(undefined, "b1")).toEqual({ state: "unknown" })
  })

  it("gives the one unpaid freight bill of the shipment, whatever its packaging", () => {
    expect(freightBill(plan([bill({})]), "b1")).toEqual({ state: "open", amount: 5_220_000, isEstimate: true, hasInvoice: false, notUpdated: null, counted: null })
    expect(freightBill(plan([bill({ isEstimate: false, invoice: "INV1" }), bill({ kind: "supplier" }), bill({ kind: "packaging" }), bill({ batchId: "b2" })]), "b1"))
      .toEqual({ state: "open", amount: 5_220_000, isEstimate: false, hasInvoice: true, notUpdated: null, counted: null })
  })

  it("says which amount the plan counts while the bill is disputed", () => {
    const disputed = bill({ isEstimate: false, isDisputed: true, expectedAmount: 8_000_000 })
    expect(freightBill(plan([disputed]), "b1")).toMatchObject({ counted: expect.stringMatching(/^The plan counts the calculated Rp.8\.000\.000\.$/) })
  })

  it("says when that amount is not up to date, so that it is not kept by mistake", () => {
    const why = { missing: ["Air freight is not calculated. Type the forwarder's bill"] }
    expect(freightBill(plan([bill({ id: "p1" })], [], { p1: why }), "b1")).toMatchObject({ state: "open", notUpdated: why })
  })

  it("knows a shipment with none recorded", () => {
    expect(freightBill(plan([], ["b1"]), "b1")).toEqual({ state: "missing" })
  })

  it("takes a bill that is neither open nor missing as paid", () => {
    expect(freightBill(plan([]), "b1")).toEqual({ state: "paid" })
    // Paid, but not in the balance yet.
    expect(freightBill(plan([bill({ paidOn: TODAY })], ["b2"]), "b1")).toEqual({ state: "paid" })
  })

  it("tells when several are unpaid", () => {
    expect(freightBill(plan([bill({}), bill({})]), "b1")).toEqual({ state: "several" })
  })
})

describe("readFreightBill", () => {
  const open = { state: "open", amount: 5_220_000, isEstimate: true, hasInvoice: false, notUpdated: null, counted: null } as const
  const read = (values: Partial<Parameters<typeof readFreightBill>[0]>) =>
    readFreightBill({ bill: open, amount: "", paidOn: "", dateUnreadable: false, orderDate: "2026-12-01", today: TODAY, ...values })
  const sent = (freight_amount: number | null, freight_paid_on: string | null) => ({ cost: { freight_amount, freight_paid_on } })

  it("sends what was typed, and nothing for an empty field", () => {
    expect(read({})).toEqual(sent(null, null))
    expect(read({ amount: "Rp 4.500.000" })).toEqual(sent(4_500_000, null))
    // The recorded amount is the one paid.
    expect(read({ paidOn: TODAY })).toEqual(sent(null, TODAY))
    expect(read({ bill: { state: "unknown" }, amount: "900000", paidOn: "2026-12-20" })).toEqual(sent(900_000, "2026-12-20"))
  })

  it.each(["7,5 juta", "0", "-5", "1.5"])("stops on the amount %j", (amount) => {
    expect(read({ amount })).toEqual({ error: expect.stringContaining("amount") })
  })

  it("stops on a date that cannot be read or has not come", () => {
    expect(read({ dateUnreadable: true })).toEqual({ error: expect.stringContaining("date") })
    expect(read({ paidOn: "2026-02-30" })).toEqual({ error: expect.stringContaining("date") })
    expect(read({ paidOn: "2026-12-23" })).toEqual({ error: expect.stringContaining("after today") })
  })

  // A mistyped year would mark the bill as already in the balance, and drop it from the plan.
  it("takes no paid date before the shipment was ordered", () => {
    for (const paidOn of ["0026-12-22", "2025-12-22", "2026-11-30"]) {
      expect(read({ amount: "900000", paidOn })).toEqual({ error: expect.stringContaining("before this shipment was ordered") })
    }
    expect(read({ paidOn: "2026-12-01" })).toEqual(sent(null, "2026-12-01"))
  })

  it("asks for the amount of a paid bill that is not recorded", () => {
    const missing = { state: "missing" } as const
    expect(read({ bill: missing, paidOn: TODAY })).toEqual({ error: expect.stringContaining("amount") })
    expect(read({ bill: missing })).toEqual(sent(null, null))
    expect(read({ bill: missing, amount: "900000", paidOn: TODAY })).toEqual(sent(900_000, TODAY))
  })

  it.each(["paid", "several"] as const)("sends nothing from fields that are hidden (%s)", (state) => {
    expect(read({ bill: { state }, amount: "nonsense", paidOn: TODAY, dateUnreadable: true })).toEqual(sent(null, null))
  })
})

describe("shownStockouts", () => {
  const shown = (input: PlanInput, result = planRestock(input)) => shownStockouts(input, result)
  const gapOf = (input: PlanInput, sku: string, result?: PlanResult) => shown(input, result).filter((gap) => gap.sku === sku).at(-1)

  it("lists only those that begin in the next 120 days", () => {
    const input = sampleShop(30_000_000)
    const gap = (from: string) => ({ sku: "Calmi", from, to: "2027-05-01", days: 1 })
    const result = { ...planRestock(input), stockouts: [gap("2026-12-29"), gap("2027-04-21"), gap("2027-04-22")] }
    expect(shown(input, result).map((s) => s.from)).toEqual(["2026-12-29", "2027-04-21"])
  })

  it("gives no end to a gap that nothing in the plan refills", () => {
    expect(gapOf(sampleShop(5_000_000, 10_000_000, 200_000), "Cervi-001")).toEqual({ sku: "Cervi-001", from: "2027-01-17", to: null })

    const calmi = sampleShop(30_000_000)
    calmi.products[3] = { ...calmi.products[3], profitPerUnit: 100, incoming: [] }
    expect(gapOf(calmi, "Calmi")).toEqual({ sku: "Calmi", from: "2026-12-28", to: null })

    const typed = { ...sampleShop(30_000_000), fixed: { date: TODAY, sku: "Cervi-001", quantity: 400 } }
    expect(gapOf(typed, "Lumi-002")).toEqual({ sku: "Lumi-002", from: "2027-02-16", to: null })
  })

  describe("at the last day the plan counts, 4 June", () => {
    const base = sampleShop(30_000_000)
    const ending = (to: string, incoming: { date: string; quantity: number }[] = [], orders: PlanResult["orders"] = []) => {
      const input = { ...base, products: base.products.map((p) => (p.sku === "Calmi" ? { ...p, incoming } : p)) }
      const result = { ...planRestock(base), orders, stockouts: [{ sku: "Calmi", from: "2027-01-10", to, days: 1 }] }
      return gapOf(input, "Calmi", result)?.to
    }
    const order = (sku: string, arrivesOn: string) => ({ date: "2027-04-21", sku, quantity: 75, supplierAmount: 1, packagingAmount: 1, packagingOn: arrivesOn, freightAmount: 1, freightOn: arrivesOn, arrivesOn })

    it("keeps an end the day before", () => {
      expect(lastCountedDate(TODAY)).toBe("2027-06-04")
      expect(ending("2027-06-03")).toBe("2027-06-03")
      expect(ending("2027-06-04")).toBeNull()
    })

    it("ends the day before a later shipment or order lands", () => {
      expect(ending("2027-06-04", [{ date: "2027-06-05", quantity: 600 }])).toBe("2027-06-04")
      expect(ending("2027-06-04", [{ date: "2027-06-20", quantity: 600 }], [order("Calmi", "2027-06-11")])).toBe("2027-06-10")
      // One that landed before the gap, an empty one and another product's refill nothing.
      expect(ending("2027-06-04", [{ date: "2027-01-02", quantity: 5 }, { date: "2027-06-20", quantity: 0 }], [order("Lumi-001", "2027-06-11")])).toBeNull()
    })
  })
})

describe("openedOrderDate", () => {
  it("starts from today, however long the page has been open", () => {
    expect(openedOrderDate({ date: "2026-12-21", typed: false }, TODAY)).toEqual({ date: TODAY, typed: false })
  })

  it("keeps a date typed into an unfinished order, not an emptied one", () => {
    expect(openedOrderDate({ date: "2026-12-15", typed: true }, TODAY)).toEqual({ date: "2026-12-15", typed: true })
    expect(openedOrderDate({ date: "", typed: true }, TODAY)).toEqual({ date: TODAY, typed: false })
  })
})

describe("settleQuantity", () => {
  const cervi = sampleShop(0).products[0]
  const key = `${TODAY} Cervi-001`
  const entry = (text: string, quantity: number, of = key) => ({ typed: { key: of, text }, tried: { key: of, quantity } })
  const none = { typed: null, tried: null }

  it("keeps a typed quantity, also while the text is not one that can be ordered", () => {
    expect(settleQuantity(none, key, cervi, 90)).toEqual({ ...none, text: "90", quantity: 90 })
    const typed = entry("100", 100)
    const kept = settleQuantity(typed, key, cervi, 90)
    expect(kept).toEqual({ ...typed, text: "100", quantity: 100 })
    // The same objects, or the card would keep on rendering.
    expect(kept.typed).toBe(typed.typed)
    expect(kept.tried).toBe(typed.tried)
    expect(settleQuantity(entry("95", 100), key, cervi, 90)).toMatchObject({ text: "95", quantity: 100 })
  })

  it("follows a new suggestion after going back to the old one", () => {
    const suggestion = (balance: number) => planRestock(sampleShop(balance)).orders[0]
    const [before, after] = [suggestion(30_000_000), suggestion(33_000_000)]
    expect([before, after]).toMatchObject([{ date: TODAY, sku: "Cervi-001", quantity: 90 }, { date: TODAY, sku: "Cervi-001", quantity: 100 }])

    // 100 is tried out, then the button or a hand types 90 again.
    const back = settleQuantity(entry("90", 90), key, cervi, before.quantity)
    expect(back).toEqual({ ...none, text: "90", quantity: 90 })
    expect(settleQuantity(back, key, cervi, after.quantity)).toEqual({ ...none, text: "100", quantity: 100 })
  })

  it("still counts as untouched once the suggestion has caught up", () => {
    const caught = settleQuantity(entry("100", 100), key, cervi, 100)
    expect(caught).toMatchObject(none)
    expect(settleQuantity(caught, key, cervi, 110)).toMatchObject({ text: "110", quantity: 110 })
  })

  it("keeps the plan of the tried quantity until the text's own is worked out", () => {
    expect(settleQuantity({ typed: { key, text: "90" }, tried: { key, quantity: 100 } }, key, cervi, 90)).toMatchObject({ text: "90", quantity: 100 })
  })

  it("drops a quantity of another order, or one that no longer fills cartons", () => {
    expect(settleQuantity(entry("100", 100, `${TODAY} Lumi-001`), key, cervi, 90)).toEqual({ ...none, text: "90", quantity: 90 })
    expect(settleQuantity(entry("90", 90), key, { ...cervi, cartonSize: 50, minQuantity: 80 }, 150)).toMatchObject({ tried: null, text: "90", quantity: 150 })
  })
})

describe("orderShortfall", () => {
  const input = sampleShop(30_000_000)
  const run = (quantity: number) => {
    const fixed = { date: TODAY, sku: "Cervi-001", quantity }
    return orderShortfall(planRestock({ ...input, fixed }), fixed, input.minBalance)
  }

  it("says how far a typed order takes the account under the minimum", () => {
    expect(run(90)).toBeNull()
    // 30.0M - 10.0M of bills - 20.0M for 100, then 1.0M of bills on 29 December.
    expect(run(100)).toEqual({ amount: 1_000_000, date: "2026-12-29" })
  })

  it("ignores a gap from before the order", () => {
    const short = sampleShop(5_000_000)
    const result = planRestock(short)
    expect(shortfall(short)).not.toBeNull()
    expect(orderShortfall(result, result.orders[0], short.minBalance)).toBeNull()
  })
})

describe("typedQuantity", () => {
  const cervi = sampleShop(0).products[0]
  it.each([
    ["90", { quantity: 90, choices: [] }],
    ["", { quantity: null, choices: [80] }], ["0", { quantity: null, choices: [80] }], ["-10", { quantity: null, choices: [80] }],
    ["85", { quantity: null, choices: [80, 90] }], ["90.5", { quantity: null, choices: [90, 100] }], ["95.5", { quantity: null, choices: [90, 100] }],
    ["40.5", { quantity: null, choices: [80] }], ["abc", { quantity: null, choices: [80] }],
  ])("reads %j", (text, expected) => expect(typedQuantity(cervi, text)).toEqual(expected))
})

it("counts the bills of all three kinds that have no amount", () => {
  const lists = (supplier: number, packaging: number, freight: number) => ({
    shipmentsWithoutSupplierPayment: Array(supplier).fill({}), shipmentsWithoutPackaging: Array(packaging).fill({}), shipmentsWithoutFreight: Array(freight).fill({}),
  })
  expect(uncountedBills(lists(0, 0, 0))).toBe(0)
  expect(uncountedBills(lists(1, 2, 3))).toBe(6)
})

it("keeps an unread notice when a later edit has another one, or none", () => {
  expect(addNotice([], undefined)).toEqual([])
  expect(addNotice(["Add Rp 18.0M"], undefined)).toEqual(["Add Rp 18.0M"])
  expect(addNotice(["Add Rp 18.0M"], "Added Rp 2.0M")).toEqual(["Add Rp 18.0M", "Added Rp 2.0M"])
  // The same edit failing twice may be twice the money.
  expect(addNotice(["Add Rp 18.0M"], "Add Rp 18.0M")).toHaveLength(2)
})

describe("billsNow", () => {
  const payment = (amount: number, dueOn: string, paidOn: string | null = null) => ({ amount, dueOn, paidOn, inBalanceAt: null, expenseRef: null, pocketTick: null }) as Payment
  it("splits what is due, sent and still to come", () => {
    expect(
      billsNow([payment(5, "2026-12-01"), payment(7, TODAY), payment(11, "2027-01-15"), payment(3, "2026-12-29"), payment(2, "2026-12-01", "2026-12-20")], TODAY, "manual"),
    ).toEqual({ due: { count: 2, amount: 12 }, sent: { count: 1, amount: 2 }, kept: { count: 0, amount: 0 }, later: { count: 2, amount: 14 }, next: { date: "2026-12-29", amount: 3 } })
    expect(billsNow([], TODAY, null).next).toBeNull()
  })

  it("counts what the balance in use does not show", () => {
    const paid = { ...payment(5, TODAY, TODAY), inBalanceAt: "2026-12-22T00:00:00Z" }
    const found = { ...payment(7, TODAY, TODAY), expenseRef: "2026-12-22|Shipping" }
    expect(billsNow([paid, found], TODAY, "manual").sent).toEqual({ count: 1, amount: 7 })
    expect(billsNow([paid, found], TODAY, "pocket").sent).toEqual({ count: 1, amount: 5 })
  })

  it("keeps a bill that he set to No apart from one the balance does not show yet", () => {
    const setToNo = { ...payment(4, TODAY, TODAY), pocketTick: false }
    const waiting = payment(9, TODAY, TODAY)
    expect(billsNow([setToNo, waiting], TODAY, "pocket")).toMatchObject({ sent: { count: 1, amount: 9 }, kept: { count: 1, amount: 4 } })
    // His word is about finance's balance only.
    expect(billsNow([setToNo, waiting], TODAY, "manual")).toMatchObject({ sent: { count: 2, amount: 13 }, kept: { count: 0, amount: 0 } })
  })

  it("counts a disputed bill at the higher amount, now and later", () => {
    const disputed = (dueOn: string) => ({ ...payment(5, dueOn), expectedAmount: 8, isDisputed: true })
    expect(billsNow([disputed(TODAY), disputed("2027-01-15")], TODAY, "pocket")).toMatchObject({
      due: { count: 1, amount: 8 }, later: { count: 1, amount: 8 }, next: { date: "2027-01-15", amount: 8 },
    })
  })
})

describe("needsNextYearHolidays", () => {
  const row = (kind: "supplier_closed" | "delivery_closed", start_date: string) => ({ kind, start_date })
  it("asks in November and December, until next year has a factory closure", () => {
    expect(needsNextYearHolidays([], "2026-10-31")).toBe(false)
    expect(needsNextYearHolidays([], "2026-11-01")).toBe(true)
    expect(needsNextYearHolidays([row("supplier_closed", "2026-10-01"), row("delivery_closed", "2027-03-09")], TODAY)).toBe(true)
    expect(needsNextYearHolidays([row("supplier_closed", "2027-01-28")], TODAY)).toBe(false)
  })
})

it("finds planned products whose costs were checked over 90 days ago", () => {
  const row = (sku: string, days: number, is_planned = true) => ({ sku, is_planned, supplier_cost: 1, packaging_cost: 0, costs_checked_on: addDays(TODAY, -days) })
  expect(staleCosts([row("a", 90), row("b", 91), row("c", 400, false)], TODAY)).toEqual(["b"])
  expect(staleCosts([{ ...row("a", 91), supplier_cost: null }, { ...row("b", 91), packaging_cost: null }], TODAY)).toEqual([])
})
