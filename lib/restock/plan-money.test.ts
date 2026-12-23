import { describe, expect, it } from "vitest"
import {
  billGap, goneMatches, isTakenOff, matchPayments, expectedSplits, isAboveCash, missedTransfer, openPayments, pickBalance, tickedByBalance, unpaidByForwarder, upcomingTransfers, withoutSupplierPayment,
  type ChosenBalance, type Payment, type PocketReading,
} from "./plan-money"

function payment(over: Partial<Payment> = {}): Payment {
  return {
    id: "p1", batchId: null, kind: "supplier", invoice: null, amount: 5_000_000,
    dueOn: "2026-12-23", paidOn: "2026-12-23", inBalanceAt: null, expenseRef: null, pocketTick: null, isEstimate: false, note: null,
    forwarder: null, expectedAmount: null, isDisputed: false, boxes: null, ...over,
  }
}

describe("billGap", () => {
  it.each([
    [105, 100, null], [106, 100, 6], [95, 100, null], [94, 100, -6], [5_400_000, 5_000_000, 400_000], [100, 100, null], [100, null, null],
  ])("of %d billed and %j calculated is %j: only over 5%% counts", (billed, calculated, gap) => {
    expect(billGap(billed, calculated)).toBe(gap)
  })
})

describe("unpaidByForwarder", () => {
  const freight = (id: string, over: Partial<Payment> = {}) => payment({ id, kind: "freight", forwarder: "Antara", paidOn: null, amount: 1_000_000, ...over })

  it("adds up what each forwarder is still owed, a disputed bill at the higher amount", () => {
    expect(unpaidByForwarder([
      freight("a"), freight("b", { isDisputed: true, expectedAmount: 1_500_000 }), freight("c", { isDisputed: true, expectedAmount: 900_000 }),
      freight("d", { isEstimate: true }), freight("n", { forwarder: "Natindo", amount: 5_000_000 }), freight("x", { forwarder: null, amount: 7 }),
    ])).toEqual([
      { forwarder: "Natindo", amount: 5_000_000, count: 1, disputed: 0, estimates: 0 },
      { forwarder: "Antara", amount: 4_500_000, count: 4, disputed: 2, estimates: 1 },
      { forwarder: null, amount: 7, count: 1, disputed: 0, estimates: 0 },
    ])
  })

  it("leaves out what is paid, and what is no freight", () => {
    expect(unpaidByForwarder([freight("a", { paidOn: "2026-12-23" }), payment({ paidOn: null })])).toEqual([])
  })
})

/** What finance's page really held on 23 December 2026. */
const reading = (over: Partial<PocketReading> = {}): PocketReading => ({
  amount: -8_400_000, sharePercent: 40, readAt: "2026-12-23T11:00:00Z", incomeThrough: "2026-12-21", expensesThrough: "2026-12-23",
  isBeforeUpload: false, isBeforeSettings: false, nextSplitOn: "2027-01-01", nextSplitAmount: 10_000_000, cashNow: 30_000_000, ...over,
})

describe("pickBalance", () => {
  const today = "2026-12-23"
  const manual = (on: string) => ({ amount: 15_000_000, on })
  const fromPocket = (expensesThrough = "2026-12-23") => ({ source: "pocket", amount: -8_400_000, expensesThrough })
  const fromManual = (on: string) => ({ source: "manual", amount: 15_000_000, asOf: on })

  it("takes finance's balance while its expenses are at most 7 days back, also over one typed today", () => {
    expect(pickBalance({ today, pocket: reading(), manual: manual(today) })).toEqual(fromPocket())
    expect(pickBalance({ today, pocket: reading({ expensesThrough: "2026-12-16" }), manual: manual(today) })).toEqual(fromPocket("2026-12-16"))
  })

  it("takes a recent typed balance once they are 8 days back", () => {
    const old = reading({ expensesThrough: "2026-12-15" })
    expect(pickBalance({ today, pocket: old, manual: manual("2026-12-16") })).toEqual(fromManual("2026-12-16"))
    expect(pickBalance({ today, pocket: old, manual: manual("2026-12-15") })).toBeNull()
    expect(pickBalance({ today, pocket: old, manual: null })).toBeNull()
  })

  it("never refuses a reading for its income: old income only understates the money", () => {
    expect(pickBalance({ today, pocket: reading({ incomeThrough: "2026-10-01" }), manual: null })).toEqual(fromPocket())
  })

  it("takes the typed balance, or none, without a reading", () => {
    expect(pickBalance({ today, pocket: null, manual: manual("2026-12-16") })).toEqual(fromManual("2026-12-16"))
    expect(pickBalance({ today, pocket: null, manual: null })).toBeNull()
  })

  it("counts a date in the future as fresh", () => {
    expect(pickBalance({ today, pocket: reading({ expensesThrough: "2026-12-24" }), manual: null })).toEqual(fromPocket("2026-12-24"))
    expect(pickBalance({ today, pocket: null, manual: manual("2026-12-24") })).toEqual(fromManual("2026-12-24"))
  })
})

describe("expectedSplits", () => {
  const splits = (over: Partial<PocketReading> = {}, today = "2026-12-23", days = 70) =>
    expectedSplits({ today, pocket: reading(over), dailyIncome: 900_000, days })
  const FEBRUARY = { date: "2027-02-01", amount: 31 * 900_000 }
  const MARCH = { date: "2027-03-01", amount: 28 * 900_000 }

  it("adds the usual income for the days finance has not counted yet, then a month of it on each 1st", () => {
    // 22 to 31 December are 10 days.
    expect(splits()).toEqual({
      splits: [{ date: "2027-01-01", amount: 10_000_000 + 10 * 900_000 }, FEBRUARY, MARCH], missedOn: null,
    })
  })

  it("takes only what finance counted once that reaches the day before", () => {
    for (const incomeThrough of ["2026-12-31", "2027-01-01"]) {
      expect(splits({ incomeThrough }).splits[0]).toEqual({ date: "2027-01-01", amount: 10_000_000 })
    }
    expect(splits({ incomeThrough: "2026-12-30" }).splits[0].amount).toBe(10_000_000 + 900_000)
  })

  it("never estimates days that belong to an earlier split", () => {
    expect(splits({ incomeThrough: "2026-11-20" }, "2026-12-05").splits[0].amount).toBe(10_000_000 + 31 * 900_000)
  })

  it("adds nothing for a split day that is reached without a new reading, and keeps those after it", () => {
    for (const today of ["2027-01-01", "2027-01-05"]) {
      expect(splits({}, today, 60)).toEqual({ splits: [FEBRUARY, MARCH], missedOn: "2027-01-01" })
    }
    expect(splits({}, "2027-02-01", 30)).toEqual({ splits: [MARCH], missedOn: "2027-01-01" })
  })

  it("counts no day twice should finance ever split in the middle of a month", () => {
    expect(splits({ nextSplitOn: "2027-01-15", incomeThrough: "2027-01-14" }).splits.slice(0, 2)).toEqual([
      { date: "2027-01-15", amount: 10_000_000 }, { date: "2027-02-01", amount: 17 * 900_000 },
    ])
  })

  it("ends with the last day asked for, in whole rupiah", () => {
    expect(splits({}, "2026-12-23", 8).splits).toEqual([])
    expect(splits({}, "2026-12-23", 9).splits).toHaveLength(1)
    const { splits: [first, second] } = expectedSplits({ today: "2026-12-23", pocket: reading(), dailyIncome: 100_000.05, days: 70 })
    expect([first.amount, second.amount]).toEqual([11_000_001, 3_100_002])
  })
})

describe("isAboveCash", () => {
  const order = (date: string, supplierAmount: number) => isAboveCash({ date, supplierAmount }, reading(), "2027-01-01")
  it("is true of an order before the next split that costs more than all pockets hold", () => {
    expect(order("2026-12-23", 30_000_001)).toBe(true)
    expect(order("2026-12-31", 30_000_001)).toBe(true)
    expect(order("2026-12-23", 30_000_000)).toBe(false)
    expect(order("2027-01-01", 99_000_000)).toBe(false)
  })
})

describe("openPayments", () => {
  const open = (over: Partial<Payment>) => openPayments([payment({ paidOn: null, ...over })], "2026-12-22", "manual")

  it("makes an overdue bill due today", () => {
    expect(open({ dueOn: "2026-12-10" })).toEqual([{ date: "2026-12-22", amount: 5_000_000 }])
  })

  it("keeps a later due date", () => {
    expect(open({ dueOn: "2027-01-15" })).toEqual([{ date: "2027-01-15", amount: 5_000_000 }])
  })

  it("subtracts today a payment the balance does not show yet", () => {
    expect(open({ dueOn: "2027-01-15", paidOn: "2026-12-21" })).toEqual([{ date: "2026-12-22", amount: 5_000_000 }])
  })

  it("keeps the higher amount of a disputed bill, whichever that is", () => {
    const bill = (amount: number, expectedAmount: number | null, isDisputed = true) =>
      open({ kind: "freight", dueOn: "2026-12-10", amount, expectedAmount, isDisputed })[0].amount
    expect([bill(500, 400), bill(400, 500), bill(400, null)]).toEqual([500, 500, 400])
    // The bill is accepted, so it is what will be paid.
    expect(bill(400, 500, false)).toBe(400)
  })

  it("drops a payment already in the balance", () => {
    expect(open({ paidOn: "2026-12-21", inBalanceAt: "2026-12-22T01:00:00Z" })).toEqual([])
  })
})

describe("upcomingTransfers", () => {
  const transfers = (next: string, over: { dailyIncome?: number; days?: number } = {}) =>
    upcomingTransfers({ today: "2026-12-22", next, everyDays: 14, dailyIncome: 900_000, days: 30, ...over })
  const moves = (...dates: string[]) => dates.map((date) => ({ date, amount: 12_600_000 }))

  it("pays one interval of income on each transfer date", () => {
    expect(transfers("2027-01-04")).toEqual(moves("2027-01-04", "2027-01-18"))
  })

  it("includes the last day of the window", () => {
    expect(transfers("2027-01-04", { days: 27 })).toEqual(moves("2027-01-04", "2027-01-18"))
    expect(transfers("2027-01-04", { days: 26 })).toEqual(moves("2027-01-04"))
  })

  it("skips a next date of today but keeps its rhythm", () => {
    expect(transfers("2026-12-22")).toEqual(moves("2027-01-05", "2027-01-19"))
  })

  it("skips past dates but keeps their rhythm", () => {
    expect(transfers("2026-12-19")).toEqual(moves("2027-01-02", "2027-01-16"))
  })

  it("rounds to whole rupiah", () => {
    expect(transfers("2027-01-04", { dailyIncome: 100_000.05, days: 13 })).toEqual([
      { date: "2027-01-04", amount: 1_400_001 },
    ])
  })
})

describe("missedTransfer", () => {
  const typed = (asOf: string): ChosenBalance => ({ source: "manual", amount: 13_000_000, asOf })
  const next = (date: string) => ({ date, amount: 12_600_000 })
  const missed = (balance: ChosenBalance, nextOn: string, today: string) =>
    missedTransfer({ balance, nextTransfer: next(nextOn), everyDays: 14, today })

  it("finds the last transfer after the balance was typed", () => {
    expect(missed(typed("2027-01-01"), "2027-01-18", "2027-01-05")).toEqual(next("2027-01-04"))
    expect(missed(typed("2027-01-03"), "2027-01-18", "2027-01-10")).toEqual(next("2027-01-04"))
  })

  it("counts one due today, unless the balance was typed today", () => {
    expect(missed(typed("2027-01-03"), "2027-01-04", "2027-01-04")).toEqual(next("2027-01-04"))
    expect(missed(typed("2027-01-04"), "2027-01-04", "2027-01-04")).toBeNull()
  })

  it("finds none when the balance is from that day or later", () => {
    expect(missed(typed("2027-01-04"), "2027-01-18", "2027-01-05")).toBeNull()
    expect(missed(typed("2027-01-05"), "2027-01-18", "2027-01-05")).toBeNull()
    expect(missed(typed("2027-01-01"), "2027-01-04", "2027-01-03")).toBeNull()
  })

  it("says nothing of a finance pocket, or without a balance or a transfer", () => {
    const pocket: ChosenBalance = { source: "pocket", amount: 1, expensesThrough: "2026-12-31" }
    expect(missed(pocket, "2027-01-18", "2027-01-05")).toBeNull()
    expect(missed(null, "2027-01-18", "2027-01-05")).toBeNull()
    expect(missedTransfer({ balance: typed("2027-01-01"), nextTransfer: null, everyDays: 14, today: "2027-01-05" })).toBeNull()
  })
})

describe("tickedByBalance", () => {
  it("takes what was paid up to today and is not in the balance", () => {
    const payments = [
      payment({ id: "today", paidOn: "2026-12-22" }), payment({ id: "old", paidOn: "2026-09-05" }), payment({ id: "later", paidOn: "2026-12-23" }),
      payment({ id: "unpaid", paidOn: null }), payment({ id: "done", paidOn: "2026-12-20", inBalanceAt: "2026-12-21T00:00:00Z" }),
    ]
    expect(tickedByBalance(payments, "2026-12-22").map((p) => p.id)).toEqual(["today", "old"])
  })
})

describe("withoutSupplierPayment", () => {
  const shipment = (batchId: string, orderDate: string) => ({ batchId, orderDate })
  const asked = (orderDate: string, balanceOn: string | null, payments: Payment[] = []) =>
    withoutSupplierPayment([shipment("b1", orderDate)], payments, balanceOn).length === 1

  it("asks for one ordered on or after the day the balance was typed", () => {
    expect(asked("2026-12-22", "2026-12-22")).toBe(true)
    expect(asked("2026-12-23", "2026-12-22")).toBe(true)
  })

  it("leaves an older one: it was paid before the balance", () => {
    expect(asked("2026-12-21", "2026-12-22")).toBe(false)
    expect(asked("2026-12-23", null)).toBe(false)
  })

  it("asks until the shipment has a supplier bill of any state", () => {
    const has = (over: Partial<Payment>) => asked("2026-12-23", "2026-12-22", [payment({ batchId: "b1", ...over })])
    expect(has({})).toBe(false)
    expect(has({ paidOn: null })).toBe(false)
    expect(has({ inBalanceAt: "2026-12-24T00:00:00Z" })).toBe(false)
    expect(has({ kind: "packaging" })).toBe(true)
    expect(has({ kind: "freight" })).toBe(true)
    expect(has({ batchId: "b2" })).toBe(true)
  })
})

describe("matchPayments", () => {
  const expense = (total: number, date = "2026-12-28", id = "e1") => ({ ref: id, date, total })
  const pair = (paymentId: string, expenseRef: string) => ({ paymentId, expenseRef })

  it("matches an expense 0.6% and 5 days away", () => {
    expect(matchPayments([payment()], [expense(5_030_000)])).toEqual([pair("p1", "e1")])
  })

  it("rejects an expense 1.7% away", () => {
    expect(matchPayments([payment()], [expense(5_085_000)])).toEqual([])
  })

  it("allows exactly 1% either way and no more", () => {
    const paid = [payment({ amount: 1_000_000 })]
    expect(matchPayments(paid, [expense(1_010_000)])).toEqual([pair("p1", "e1")])
    expect(matchPayments(paid, [expense(990_000)])).toEqual([pair("p1", "e1")])
    expect(matchPayments(paid, [expense(1_010_001)])).toEqual([])
    expect(matchPayments(paid, [expense(989_999)])).toEqual([])
  })

  it("allows exactly 7 days either way and no more", () => {
    const at = (date: string) => matchPayments([payment()], [expense(5_000_000, date)])
    expect(at("2026-12-30")).toHaveLength(1)
    expect(at("2026-12-16")).toHaveLength(1)
    expect(at("2026-12-31")).toEqual([])
    expect(at("2026-12-15")).toEqual([])
  })

  it("chooses neither of two bills that could take one expense", () => {
    expect(matchPayments([payment(), payment({ id: "p2" })], [expense(5_000_000)])).toEqual([])
    expect(matchPayments([payment({ amount: 1_000_000 }), payment({ id: "p2", amount: 1_006_000 })], [expense(1_005_000)])).toEqual([])
  })

  it("chooses neither of two expenses that could be one bill", () => {
    expect(matchPayments([payment()], [expense(5_000_000), expense(5_005_000, "2026-12-22", "e2")])).toEqual([])
  })

  it("chooses the same amount on the same day over anything else", () => {
    const same = expense(5_000_000, "2026-12-23")
    expect(matchPayments([payment()], [expense(5_000_000, "2026-12-24", "e2"), same])).toEqual([pair("p1", "e1")])
    expect(matchPayments([payment({ id: "p2", paidOn: "2026-12-24" }), payment()], [same])).toEqual([pair("p1", "e1")])
  })

  it("chooses nothing when even the same amount on the same day is there twice", () => {
    const same = expense(5_000_000, "2026-12-23")
    expect(matchPayments([payment(), payment({ id: "p2" })], [same])).toEqual([])
    expect(matchPayments([payment()], [same, { ...same, ref: "e2" }])).toEqual([])
  })

  it("gives the other bill what is left once one is certain", () => {
    const other = payment({ id: "p2", paidOn: "2026-12-26" })
    const expenses = [expense(5_000_000, "2026-12-28", "e2"), expense(5_000_000, "2026-12-23")]
    expect(matchPayments([other, payment()], expenses)).toEqual(expect.arrayContaining([pair("p1", "e1"), pair("p2", "e2")]))
  })

  it("ignores unpaid bills", () => {
    expect(matchPayments([payment({ paidOn: null })], [expense(5_000_000)])).toEqual([])
  })

  it("matches a bill that only the typed balance shows: that is another balance", () => {
    expect(matchPayments([payment({ inBalanceAt: "2026-12-24T00:00:00Z" })], [expense(5_000_000)])).toEqual([pair("p1", "e1")])
  })

  it("leaves a combined expense unmatched", () => {
    const payments = [payment({ amount: 15_000_000 }), payment({ id: "p2", amount: 3_000_000 })]
    expect(matchPayments(payments, [expense(18_000_000)])).toEqual([])
  })

  it("does not use a stored expense, or its bill, again", () => {
    const stored = payment({ expenseRef: "e1" })
    const other = payment({ id: "p2" })
    expect(matchPayments([stored, other], [expense(5_000_000)])).toEqual([])
    expect(matchPayments([stored, other], [expense(5_000_000), expense(5_000_000, "2026-12-26", "e2")])).toEqual([pair("p2", "e2")])
  })

  it("gives nothing to a bill the owner decided on", () => {
    for (const pocketTick of [true, false]) expect(matchPayments([payment({ pocketTick })], [expense(5_000_000)])).toEqual([])
  })

  it("leaves an expense that may be a bill the owner says is taken off, but not one he says is not", () => {
    const decided = (pocketTick: boolean) => [payment({ pocketTick }), payment({ id: "p2", paidOn: "2026-12-26" })]
    expect(matchPayments(decided(true), [expense(5_000_000)])).toEqual([])
    expect(matchPayments(decided(false), [expense(5_000_000)])).toEqual([pair("p2", "e1")])
  })

  it("gives a same-day expense to nobody while it may be one the owner says is taken off", () => {
    const ticked = payment({ id: "yes", pocketTick: true, paidOn: "2026-12-26" })
    const same = expense(5_000_000, "2026-12-23")
    expect(matchPayments([ticked, payment()], [same])).toEqual([])
    expect(matchPayments([{ ...ticked, amount: 4_975_000 }, payment()], [same])).toEqual([])
    // Too far off, or the owner's own no: then there is no doubt.
    expect(matchPayments([{ ...ticked, amount: 4_000_000 }, payment()], [same])).toEqual([pair("p1", "e1")])
    expect(matchPayments([{ ...ticked, pocketTick: false }, payment()], [same])).toEqual([pair("p1", "e1")])
    // His is the same-day one, so the other gets nothing either.
    expect(matchPayments([{ ...ticked, paidOn: "2026-12-23" }, payment({ paidOn: "2026-12-26" })], [same])).toEqual([])
  })

  describe("a day's total that could also be several bills together", () => {
    const [a, b] = [payment({ id: "a", amount: 3_000_000 }), payment({ id: "b", amount: 1_500_000 })]
    const c = payment({ id: "c", amount: 4_500_000, paidOn: "2026-12-26" })
    const day = expense(4_500_000, "2026-12-23")

    it("is given to none, not even to one of the same amount and day", () => {
      expect(matchPayments([a, b, c], [day])).toEqual([])
      expect(matchPayments([a, b, { ...c, paidOn: "2026-12-23" }], [day])).toEqual([])
      expect(matchPayments([a, { ...b, amount: 1_540_000 }, c], [day])).toEqual([])
      expect(matchPayments([{ ...a, pocketTick: true }, { ...b, pocketTick: true }, c], [day])).toEqual([])
      expect(matchPayments([a, { ...b, amount: 1_000_000 }, payment({ id: "d", amount: 500_000 }), c], [day])).toEqual([])
    })

    it("is given when they do not add up, are too long ago, or are not to be found there", () => {
      const only = [pair("c", "e1")]
      expect(matchPayments([a, { ...b, amount: 1_600_000 }, c], [day])).toEqual(only)
      expect(matchPayments([a, { ...b, paidOn: "2026-12-15" }, c], [day])).toEqual(only)
      expect(matchPayments([a, { ...b, paidOn: null }, c], [day])).toEqual(only)
      expect(matchPayments([a, { ...b, expenseRef: "e9" }, c], [day])).toEqual(only)
      expect(matchPayments([a, { ...b, pocketTick: false }, c], [day])).toEqual(only)
    })

    it("is given when the bill is part of them: it is then taken off either way", () => {
      expect(matchPayments([c, payment({ id: "d", amount: 20_000 })], [day])).toEqual([pair("c", "e1")])
    })

    it("still competes, so another expense is not certain", () => {
      expect(matchPayments([a, b, c], [day, expense(4_500_000, "2027-01-02", "e2")])).toEqual([])
    })
  })
})

describe("goneMatches", () => {
  const REF = "2026-12-23|Shipping"
  const stored = payment({ expenseRef: REF })
  const december = [{ from: "2026-12-01", to: "2026-12-24" }]
  const isGone = (total: number | null, over: Partial<Payment> = {}, covered = december) =>
    goneMatches([{ ...stored, ...over }], total === null ? [] : [{ ref: REF, date: "2026-12-23", total }], covered).length === 1

  it("keeps one whose expense is no more than 1% below the bill, however high", () => {
    expect([5_000_000, 9_000_000].map((total) => isGone(total))).toEqual([false, false])
    expect([990_000, 989_999].map((total) => isGone(total, { amount: 1_000_000 }))).toEqual([false, true])
  })

  it("takes back one whose expense is gone from a day the balance covers", () => {
    expect(isGone(null)).toBe(true)
    expect(isGone(null, {}, [{ from: "2026-12-01", to: "2026-12-23" }])).toBe(true)
  })

  it("leaves one on a day that is not covered", () => {
    expect(isGone(null, {}, [])).toBe(false)
    expect(isGone(null, {}, [{ from: "2026-12-01", to: "2026-12-22" }, { from: "2027-01-01", to: "2027-01-02" }])).toBe(false)
  })

  it("follows the owner: no gives up the expense, yes keeps to the same rules", () => {
    expect(isGone(5_000_000, { pocketTick: false })).toBe(true)
    expect(isGone(null, { pocketTick: false }, [])).toBe(true)
    expect(isGone(5_000_000, { pocketTick: true })).toBe(false)
    expect(isGone(null, { pocketTick: true })).toBe(true)
  })

  it("takes back one whose paid date was moved over 7 days away", () => {
    expect(isGone(5_000_000, { paidOn: "2026-12-30" })).toBe(false)
    expect(isGone(5_000_000, { paidOn: "2026-12-31" })).toBe(true)
  })

  it("has nothing to say of a bill without an expense", () => {
    expect(isGone(null, { expenseRef: null, pocketTick: false })).toBe(false)
  })
})

describe("isTakenOff", () => {
  const typed = { inBalanceAt: "2026-12-24T00:00:00Z" }
  it.each<[string, Partial<Payment>, boolean, boolean]>([
    ["nothing", {}, false, false],
    ["a typed tick", typed, true, false],
    ["an expense", { expenseRef: "e1" }, false, true],
    ["the owner's yes", { pocketTick: true }, false, true],
    ["the owner's no over an expense", { pocketTick: false, expenseRef: "e1" }, false, false],
    ["a typed tick and the owner's no", { ...typed, pocketTick: false }, true, false],
  ])("of a bill with %s follows the balance in use", (_, over, manual, pocket) => {
    expect(isTakenOff(payment(over), "manual")).toBe(manual)
    expect(isTakenOff(payment(over), null)).toBe(manual)
    expect(isTakenOff(payment(over), "pocket")).toBe(pocket)
  })
})
