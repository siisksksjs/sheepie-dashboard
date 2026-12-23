import { describe, expect, it } from "vitest"

import type { OrderReason } from "./plan"
import type { Payment, PocketReading } from "./plan-money"
import {
  aboveCashText, accountName, ARRIVAL_NO_ANSWER, balanceHelp, balanceText, billsText, boxesText, cashText,
  closureText, comparisonText, costHelp, countedText, dayRange, dayText, everyText, forwarderChangeText,
  forwarderTotalText, gapText, inBalanceText, isRestNote, itemsText, LOG_ORDER_NOTE, millions, missedTransferText, missingText,
  monthText, nextSplitText, notUpdatedText, orderFailureText, paymentText, pocketMark, pocketNotice,
  pocketUseText, productLabel, readText, reasonText, REMOVE_SHIPMENT, rupiahText, shareText, stockoutText,
  tickedPaymentText, uncountedBillsText,
} from "./plan-text"

/** Intl writes a no-break space after "Rp". */
const plain = (text: string) => text.replaceAll("\u00a0", " ")

const TODAY = "2026-12-22"

describe("millions", () => {
  it.each([
    [18_030_000, "Rp 18.0M"], [25_950_000, "Rp 26.0M"], [999_600, "Rp 1.0M"], [999_499, "Rp 999K"], [84_600, "Rp 85K"], [17_600, "Rp 18K"], [400, "Rp 400"], [0, "Rp 0"],
    [-6_960_000, "-Rp 7.0M"], [-0.2, "Rp 0"],
  ])("writes %d as %s", (amount, text) => expect(millions(amount)).toBe(text))
})

describe("dates", () => {
  it.each([
    ["2027-01-04", "Jan 4"], ["2026-12-01", "Dec 1"], ["2027-10-01", "Oct 1"], ["2025-12-30", "Dec 30, 2025"], ["2028-01-04", "Jan 4, 2028"],
  ])("writes %s as %s", (date, text) => expect(dayText(date, TODAY)).toBe(text))

  it.each([
    ["2027-01-08", "2027-01-20", "Jan 8 – 20"], ["2027-01-28", "2027-02-21", "Jan 28 – Feb 21"], ["2027-04-03", "2027-04-03", "Apr 3"],
    ["2025-03-03", "2025-03-05", "Mar 3, 2025 – Mar 5, 2025"],
  ])("writes %s to %s as %s", (start, end, text) => expect(dayRange(start, end, TODAY)).toBe(text))

  it("names a month", () => expect(monthText("2027-01")).toBe("Jan"))

  it.each([[14, "every 2 weeks"], [7, "every week"], [1, "every day"], [10, "every 10 days"]])("%d days is %s", (days, text) =>
    expect(everyText(days)).toBe(text))
})

describe("reasonText", () => {
  const reason = (extra: Partial<OrderReason> = {}): OrderReason => ({
    runsOutOn: "2027-01-24", lossIfLater: 9_200_000, waitingFor: null, ...extra,
  })

  it("says when it runs out and what waiting costs", () => {
    expect(reasonText(reason(), "2027-01-04")).toBe("Runs out Jan 24. Waiting until Jan 4 would lose about Rp 9.2M.")
  })

  it("ends with what the order waits for", () => {
    expect(reasonText(reason({ waitingFor: "money" }), "2027-01-04")).toBe(
      "Runs out Jan 24. Waiting until Jan 4 would lose about Rp 9.2M. Waiting for money.",
    )
    expect(reasonText(reason({ waitingFor: "factory" }), "2027-01-04")).toMatch(/ Waiting for the factory to reopen\.$/)
  })

  it("leaves out a small loss, and a wait without a date", () => {
    expect(reasonText(reason({ lossIfLater: 99_999 }), "2027-01-04")).toBe("Runs out Jan 24.")
    expect(reasonText(reason({ lossIfLater: 100_000 }), "2027-01-04")).toBe("Runs out Jan 24. Waiting until Jan 4 would lose about Rp 100K.")
    expect(reasonText(reason(), null)).toBe("Runs out Jan 24.")
  })

  it("does not announce a run-out that has already happened, or one that never comes", () => {
    expect(reasonText(reason({ lossIfLater: 0 }), null, true)).toBe("Out of stock now.")
    expect(reasonText(reason({ runsOutOn: null, lossIfLater: 0 }), null)).toBe("Stock would last without this order.")
  })
})

/** What finance's page really held on 23 December 2026, read that evening. */
const reading = (over: Partial<PocketReading> = {}): PocketReading => ({
  amount: -8_400_000, sharePercent: 40, readAt: "2026-12-22T23:00:00Z", incomeThrough: "2026-12-21", expensesThrough: "2026-12-23",
  isBeforeUpload: false, isBeforeSettings: false, nextSplitOn: "2027-01-01", nextSplitAmount: 10_000_000, cashNow: 30_000_000, ...over,
})

describe("balanceText", () => {
  const typed = (asOf: string) => ({ source: "manual" as const, amount: 1, asOf })
  const pocket = (expensesThrough: string) => ({ source: "pocket" as const, amount: 1, expensesThrough })

  it("says how old a typed balance is", () => {
    expect(balanceText(typed("2026-12-17"), TODAY)).toBe("Typed in 5 days ago")
    expect(balanceText(typed("2026-12-21"), TODAY)).toBe("Typed in yesterday")
    expect(balanceText(typed(TODAY), TODAY)).toBe("Typed in today")
  })

  it("names how far finance's expenses reach once that is over 2 days ago", () => {
    expect(balanceText(pocket("2026-12-20"), TODAY)).toBe("From finance")
    expect(balanceText(pocket("2026-12-19"), TODAY)).toBe("From finance, expenses only up to Dec 19")
  })
})

describe("shareText", () => {
  it("says where the share comes from", () => {
    expect(shareText(40, reading())).toBe("40%, from finance")
    expect(shareText(38.5, reading())).toBe("38.5%, from finance")
    expect(shareText(40, null)).toBe("40%")
  })
})

it("says what all pockets hold, and that some of it is still in the wallets", () => {
  expect(cashText(reading())).toBe("All pockets together: Rp 30.0M, including money still in the Shopee and Tokopedia wallets.")
})

describe("nextSplitText", () => {
  it("calls the money an estimate and tells apart what finance has counted", () => {
    expect(nextSplitText({ date: "2027-01-01", amount: 19_000_000, counted: 10_000_000 }, reading(), TODAY)).toBe(
      "Estimate, Rp 10.0M of it counted up to Dec 21",
    )
    expect(nextSplitText({ date: "2027-01-01", amount: 10_000_000, counted: 10_000_000 }, reading({ incomeThrough: "2026-12-31" }), TODAY)).toBe(
      "Estimate, all of it counted up to Dec 31",
    )
    expect(nextSplitText({ date: "2027-02-01", amount: 27_900_000, counted: null }, reading(), TODAY)).toBe(
      "Estimate from your usual income",
    )
  })
})

describe("pocketNotice", () => {
  type Source = "pocket" | "manual" | null
  const paid = { paidOn: "2026-12-20", expenseRef: null, pocketTick: null } as Payment
  const notice = (
    pocket: PocketReading | null, source: Source, missedSplitOn: string | null = null, isOldReading = false, today = TODAY, payments: Payment[] = [paid],
  ) =>
    pocketNotice({
      pocket, isOldReading, missedSplitOn, payments,
      balance: source === null ? null : source === "manual" ? { source, amount: 1, asOf: today } : { source, amount: 1, expensesThrough: today },
    }, today)

  it("says nothing of a good reading, or before the first one", () => {
    expect(notice(reading(), "pocket")).toBeNull()
    expect(notice(null, null)).toBeNull()
    expect(notice(null, "manual")).toBeNull()
  })

  it("says when finance was last read once that is long ago", () => {
    const read = reading({ readAt: "2026-12-22T23:00:00Z" })
    expect(notice(read, "pocket", null, true, "2026-12-25")).toBe("Finance's balance was last read on Dec 23. Press Refresh now.")
    // A new reading may well contain the upload.
    expect(notice({ ...read, isBeforeUpload: true }, "pocket", null, true, "2026-12-25")).toBe("Finance's balance was last read on Dec 23. Press Refresh now.")
  })

  it("does not ask finance for a split that a new reading may show", () => {
    expect(notice(reading({ readAt: "2026-12-30T23:00:00Z" }), "pocket", "2027-01-01", true, "2027-01-02")).toBe(
      "Finance's balance was last read on Dec 31, 2026. Finance's money of Jan 1 is not in this balance yet, so the plan does not count it. Press Refresh now.",
    )
  })

  it("names an old reading as the cause before finance's uploads", () => {
    const old = reading({ readAt: "2026-12-22T23:00:00Z", expensesThrough: "2026-12-23" })
    expect(notice(old, "manual", null, true, "2026-12-30")).toBe(
      "The plan uses the balance you typed: finance's balance was last read on Dec 23. Press Refresh now to use finance's again.",
    )
    expect(notice(old, null, null, true, "2026-12-31")).toBe(
      "Finance's balance is too old to use: it was last read on Dec 23. Press Refresh now, or type the balance below.",
    )
  })

  it("says why a reading is too old and what to do", () => {
    const old = reading({ expensesThrough: "2026-12-12" })
    expect(notice(old, "manual")).toBe(
      "The plan uses the balance you typed: finance's expenses only reach Dec 12, over 7 days ago. To use finance's balance again, upload the latest expenses there, open finance's page once, then press Refresh now.",
    )
    expect(notice(old, null)).toBe(
      "Finance's balance is too old to use: its expenses only reach Dec 12, over 7 days ago. Upload the latest expenses there, open finance's page once, then press Refresh now. Or type the balance below.",
    )
    // They are uploaded already.
    expect(notice({ ...old, isBeforeUpload: true }, "manual")).toBe(
      "The plan uses the balance you typed: finance's expenses only reach Dec 12, over 7 days ago. To use finance's balance again, open finance's page once, then press Refresh now.",
    )
  })

  it("says that the balance is from before the last upload", () => {
    expect(notice(reading({ isBeforeUpload: true }), "pocket")).toBe(
      "This balance is from before finance's last upload. Open finance's page once, then press Refresh now.",
    )
  })

  it("says that a split is not in the balance", () => {
    expect(notice(reading(), "pocket", "2026-12-20")).toBe(
      "Finance's money of Dec 20 is not in this balance yet, so the plan does not count it. Open finance's page once, then press Refresh now.",
    )
    expect(notice(reading(), "pocket", TODAY)).toBe(
      "Finance's money of today is not in this balance yet, so the plan does not count it. Open finance's page once, then press Refresh now.",
    )
  })

  it("does not promise finance's balance back when its expenses are old as well", () => {
    const old = reading({ readAt: "2026-12-22T23:00:00Z", expensesThrough: "2026-12-23" })
    expect(notice(old, "manual", null, true, "2026-12-30")).toContain("Press Refresh now to use finance's again.")
    expect(notice(old, "manual", null, true, "2026-12-31")).toBe(
      "The plan uses the balance you typed: finance's balance was last read on Dec 23. Press Refresh now. Finance's balance is used again only if its expenses then reach the last 7 days.",
    )
  })

  it("says why paid bills were not found, when finance changed its settings", () => {
    const changed = reading({ isBeforeSettings: true })
    const says = "Finance changed its settings after this balance, so the plan could not look for your paid bills in its expenses and still subtracts them. Open finance's page once, then press Refresh now."
    expect(notice(changed, "pocket")).toBe(says)
    expect(notice(changed, "pocket", "2026-12-20")).toContain("still subtracts them. Finance's money of Dec 20")
    // A new reading may see it already, and a typed balance has nothing to do with it.
    expect(notice(changed, "pocket", null, true, "2026-12-25")).toBe("Finance's balance was last read on Dec 23. Press Refresh now.")
    expect(notice(changed, "manual")).not.toContain("settings")
  })

  it("does not mention finance's settings when no paid bill waits to be found", () => {
    const changed = reading({ isBeforeSettings: true })
    for (const over of [{ paidOn: null }, { expenseRef: "2026-12-20|Shipping" }, { pocketTick: false }]) {
      expect(notice(changed, "pocket", null, false, TODAY, [{ ...paid, ...over }])).toBeNull()
    }
  })

  it("asks only once when both are so", () => {
    expect(notice(reading({ isBeforeUpload: true }), "pocket", "2026-12-20")).toBe(
      "This balance is from before finance's last upload. Finance's money of Dec 20 is not in this balance yet, so the plan does not count it. Open finance's page once, then press Refresh now.",
    )
  })
})

describe("pocketUseText", () => {
  const use = (balance: Parameters<typeof pocketUseText>[0]["balance"], isOldReading: boolean) =>
    pocketUseText({ pocket: reading({ expensesThrough: "2026-12-12" }), balance, isOldReading }, TODAY)

  it("says in Settings whether the plan uses finance's balance, and why not", () => {
    expect(use({ source: "pocket", amount: 1, expensesThrough: TODAY }, true)).toBe(
      "The plan uses this balance. One you type below is only used when finance's expenses are over 7 days old.",
    )
    expect(use(null, false)).toBe("Its expenses only reach Dec 12, over 7 days ago, so the plan does not use it.")
    expect(use(null, true)).toBe("This reading is too old, so the plan does not use it.")
  })
})

it("names the balance in use", () => {
  expect(["pocket", "manual", null].map((source) => accountName(source as "pocket" | "manual" | null))).toEqual(["Restock pocket", "stock account", "stock account"])
})

it("says how far back the payments go that are already in the balance", () => {
  expect(inBalanceText(3, "manual", TODAY)).toBe("3 in the last 30 days")
  expect(inBalanceText(3, "pocket", TODAY)).toBe("3: found since Nov 1, or set by hand")
})

it("says when finance was last read, in Jakarta time", () => {
  expect(readText(reading({ readAt: "2026-12-21T23:00:00Z" }), TODAY)).toBe("-Rp 8.4M, read today at 06:00")
  expect(readText(reading({ readAt: "2026-12-18T23:00:00+00:00" }), TODAY)).toBe("-Rp 8.4M, read Dec 19 at 06:00")
})

it("warns of a supplier payment above all pockets together", () => {
  expect(aboveCashText(50_000_000, 1, reading())).toBe(
    "The next order's supplier bill of Rp 50.0M is more than all pockets hold together (Rp 30.0M). Ask finance before you order.",
  )
  expect(aboveCashText(50_000_000, 2, reading())).toBe(
    "The next order's 2 supplier bills, Rp 50.0M together, are more than all pockets hold together (Rp 30.0M). Ask finance before you order.",
  )
})

describe("pocketMark", () => {
  const mark = (over: Partial<Parameters<typeof pocketMark>[0]>) =>
    pocketMark({ paidOn: "2026-12-20", expenseRef: null, pocketTick: null, ...over }, "2026-12-21", TODAY)

  it("says whether finance's expenses hold the payment", () => {
    expect(mark({ expenseRef: "2026-12-21|Sheepie - Inventory" })).toEqual({ text: "Found in finance's expenses, Dec 21", hint: null })
    expect(mark({ paidOn: "2026-12-21" })).toEqual({ text: "Not found in finance's expenses yet", hint: null })
  })

  it("asks to check one that should be there by now", () => {
    expect(mark({})).toEqual({
      text: "Not found in finance's expenses yet",
      hint: "Check this one: finance's expenses already reach Dec 21. If it is among them, the plan takes it off a second time.",
    })
  })

  it("gives the owner's word over what was found, without asking again", () => {
    expect(mark({ pocketTick: true })).toEqual({ text: "Set by hand: taken off", hint: null })
    expect(mark({ pocketTick: false, expenseRef: "2026-12-23|Shipping Cost" })).toEqual({ text: "Set by hand: not taken off", hint: null })
  })
})

describe("closureText", () => {
  const closure = { name: "CNY", start: "2027-01-28", end: "2027-02-21", kind: "supplier_closed" as const, upliftPercent: 0, confirmed: true }
  it.each([
    [closure, "CNY: factory closed, no orders from Jan 21"],
    [{ ...closure, kind: "delivery_closed" as const }, "CNY: no deliveries"],
    [{ ...closure, kind: "demand" as const, upliftPercent: 30 }, "CNY: 30% more sales expected"],
    [{ ...closure, kind: "demand" as const }, "CNY: usual sales expected"],
  ])("explains %o", (given, text) => expect(closureText(given, 7)).toBe(text))
})

describe("stockoutText", () => {
  const gap = { from: "2027-01-08", to: "2027-01-20" }
  it("says when a new order cannot help", () => {
    expect(stockoutText(gap, TODAY, "2027-02-01")).toBe("Out Jan 8 – 20. A new sea order cannot arrive sooner.")
    expect(stockoutText(gap, TODAY, "2027-01-20")).toBe("Out Jan 8 – 20.")
  })
  it("treats one from tomorrow as already there", () => {
    expect(stockoutText({ ...gap, from: "2026-12-23" }, TODAY, null)).toBe("Out until Jan 20.")
  })
  it("gives no end date to one that nothing refills", () => {
    expect(stockoutText({ ...gap, to: null }, TODAY, "2027-02-01")).toBe("Out from Jan 8. No order in this plan refills it.")
    expect(stockoutText({ from: "2026-12-23", to: null }, TODAY, "2027-02-01")).toBe("Out from now on. No order in this plan refills it.")
  })
})

describe("paymentText", () => {
  const names = { "Cervi-001": "CerviCloud Pillow" }
  const shipment = { orderDate: "2026-09-12", items: [{ sku: "Cervi-001", quantity: 90 }, { sku: "Old-1", quantity: 1_000 }] }
  const payment = (extra: Partial<Payment>): Payment => ({
    id: "p", batchId: "b", kind: "freight", invoice: null, amount: 1, dueOn: TODAY, paidOn: null, inBalanceAt: null, expenseRef: null, pocketTick: null,
    isEstimate: false, note: null, forwarder: null, expectedAmount: null, isDisputed: false, boxes: null, ...extra,
  })

  it("names what was shipped", () => {
    expect(itemsText(shipment.items, names)).toBe("CerviCloud Pillow 90, Old-1 1.000")
    expect(paymentText(payment({ invoice: "MI1", note: "Rush" }), shipment, names, TODAY)).toEqual({
      title: "CerviCloud Pillow 90, Old-1 1.000", detail: "Freight · ordered Sep 12 · invoice MI1 · Rush",
    })
    expect(paymentText(payment({ kind: "packaging" }), shipment, names, TODAY).detail).toBe("Local packaging · ordered Sep 12")
  })

  it("tells apart what a new balance takes as paid", () => {
    const paid = { paidOn: TODAY, amount: 18_000_000 }
    const text = (extra: Partial<Payment>, of: typeof shipment | undefined = shipment) =>
      plain(tickedPaymentText(payment({ ...paid, ...extra }), of && { ...of, items: of.items.slice(0, 1) }, names, TODAY))
    expect(text({ kind: "supplier" })).toBe("CerviCloud Pillow 90, supplier bill, Rp 18.000.000, paid Dec 22")
    expect(text({ kind: "freight", paidOn: "2025-12-30" })).toBe("CerviCloud Pillow 90, freight, Rp 18.000.000, paid Dec 30, 2025")
    expect(text({ kind: "packaging" })).toBe("CerviCloud Pillow 90, local packaging, Rp 18.000.000, paid Dec 22")
    expect(text({ kind: "other", note: "Boxes" })).toBe("CerviCloud Pillow 90, Boxes, Rp 18.000.000, paid Dec 22")
    const loose = payment({ ...paid, kind: "other", batchId: null, note: "Boxes" })
    expect(plain(tickedPaymentText(loose, undefined, names, TODAY))).toBe("Boxes, Rp 18.000.000, paid Dec 22")
    expect(plain(tickedPaymentText({ ...loose, note: null }, undefined, names, TODAY))).toBe("Other bill, Rp 18.000.000, paid Dec 22")
  })

  it("falls back on the note, then on the kind", () => {
    const other = { batchId: null, kind: "other" as const }
    expect(paymentText(payment({ ...other, note: "Boxes" }), undefined, names, TODAY)).toEqual({ title: "Boxes", detail: "Other bill" })
    expect(paymentText(payment({ ...other, invoice: "X" }), undefined, names, TODAY)).toEqual({ title: "Other bill", detail: "invoice X" })
  })
})

describe("a freight bill", () => {
  it.each([
    [400_000, "Antara billed Rp 0.4M more than calculated."], [-1_340_000, "Antara billed Rp 1.3M less than calculated."],
    [100_000, "Antara billed Rp 0.1M more than calculated."], [20_000, "Antara billed Rp 20K more than calculated."],
  ])("that is %d off says so", (gap, text) => expect(gapText("Antara", gap)).toBe(text))

  it("says which amount the plan counts while a bill is disputed", () => {
    const text = (amount: number, expectedAmount: number | null, isDisputed = true) => {
      const counted = countedText({ amount, expectedAmount, isDisputed })
      return counted && plain(counted)
    }
    expect(text(5_000, 4_000)).toBe("The plan counts the billed Rp 5.000.")
    expect(text(4_000, 5_000)).toBe("The plan counts the calculated Rp 5.000.")
    expect(text(4_000, 4_000)).toBe("The plan counts Rp 4.000.")
    expect(text(4_000, null)).toBe("The plan counts the billed Rp 4.000.")
    expect(text(4_000, 5_000, false)).toBeNull()
  })

  it("names the boxes that were typed", () => {
    const names = { "Calmi-001": "Calmi White", "Calmi-002": "Calmi Blue" }
    const box = { boxes: 2, lengthCm: 40, widthCm: 30.5, heightCm: 20 }
    expect(boxesText([{ skus: ["Calmi-001", "Calmi-002"], ...box }, { skus: ["Old"], ...box, boxes: 1 }], names)).toEqual([
      "2 boxes of 40 × 30.5 × 20 cm: Calmi White, Calmi Blue", "1 box of 40 × 30.5 × 20 cm: Old",
    ])
  })

  it("adds up a forwarder's bills in words", () => {
    const total = { forwarder: "Antara", amount: 4_500_000, count: 4, disputed: 0, estimates: 0 }
    expect(plain(forwarderTotalText(total))).toBe("Rp 4.500.000 in 4 bills")
    expect(plain(forwarderTotalText({ ...total, count: 1 }))).toBe("Rp 4.500.000 in 1 bill")
    expect(plain(forwarderTotalText({ ...total, disputed: 2, estimates: 1 }))).toBe(
      "Rp 4.500.000 in 4 bills: 2 waiting for a corrected invoice, 1 still an estimate",
    )
  })
})

describe("comparisonText", () => {
  const options = [{ forwarder: "Antara", amount: 2_240_000 }, { forwarder: "Natindo", amount: 2_560_000 }]
  const leftOut = [{ forwarder: "Half", missing: ["Half has no rate for Umum"] }]

  it("names every forwarder with its amount, and the one without a price", () => {
    const text = comparisonText({ options, leftOut }, "Antara")
    expect(text && plain(text.line!)).toBe("Freight by sea, cheapest first: Antara Rp 2.240.000 (your usual) · Natindo Rp 2.560.000")
    expect(text?.leftOut).toBe("Not compared: Half has no rate for Umum.")
    expect(comparisonText({ options, leftOut: [] }, "Antara")?.leftOut).toBeNull()
  })

  it("says nothing when there is nothing to compare", () => {
    expect(comparisonText({ options: options.slice(0, 1), leftOut: [] }, "Antara")).toBeNull()
    expect(comparisonText({ options: [], leftOut }, "Antara")).toEqual({ line: null, leftOut: "Not compared: Half has no rate for Umum." })
  })
})

it("says what a product lacks without repeating its name", () => {
  expect(missingText("Cozy", ["Cozy has no supplier cost", "Cozy has no box size", "Antara has no rate for Umum"])).toBe(
    "no supplier cost, no box size, Antara has no rate for Umum",
  )
})

describe("a bill without an amount", () => {
  it("is counted, and said to be missing", () => {
    expect(uncountedBillsText(0)).toBeNull()
    expect(uncountedBillsText(1)).toBe("1 bill has no amount yet, so this plan does not count it.")
    expect(uncountedBillsText(2)).toBe("2 bills have no amount yet, so this plan does not count them.")
  })

  const bills = (over: Partial<Parameters<typeof billsText>[0]> = {}) => {
    const none = { count: 0, amount: 0 }
    return { due: none, sent: none, kept: none, later: none, next: null, ...over }
  }

  it("keeps the figure from saying that nothing is due", () => {
    expect(billsText(bills(), 0, TODAY)).toEqual({ value: "None", note: null })
    expect(billsText(bills(), 2, TODAY)).toEqual({ value: "None known", note: null })
    expect(billsText(bills({ due: { count: 1, amount: 5_000_000 } }), 1, TODAY)).toEqual({ value: "Rp 5.0M", note: null })
  })

  it("names what is paid but still in the balance before what comes later", () => {
    const later = { later: { count: 3, amount: 9_000_000 }, next: { date: "2026-12-29", amount: 1 } }
    expect(billsText(bills(later), 0, TODAY).note).toBe("Rp 9.0M more later, next on Dec 29")
    const paid = { sent: { count: 1, amount: 3_000_000 }, kept: { count: 1, amount: 2_000_000 } }
    expect(billsText(bills({ ...later, ...paid }), 0, TODAY).note).toBe("Plus Rp 5.0M paid, not in the balance yet")
  })
})

describe("a typed balance below zero", () => {
  it("is written with its minus everywhere", () => {
    expect(balanceHelp({ last: { amount: -5_000_000, on: "2026-12-20" }, nextTransferOn: null, today: TODAY }).replaceAll("\u00a0", " ")).toBe(
      "Include every bill you have paid so far. If the account is overdrawn, start with a minus. Last typed in: -Rp 5.000.000 on Dec 20.",
    )
  })
})

it("knows the rest of a bill by its note, also by the older wording", () => {
  expect(isRestNote("Rest of the supplier bill for CerviCloud Pillow 180, ordered Dec 18", "supplier")).toBe(true)
  expect(isRestNote("Rest of the supplier payment for CerviCloud Pillow 180, ordered Dec 18", "supplier")).toBe(true)
  expect(isRestNote("Rest of the freight for CerviCloud Pillow 180", "supplier")).toBe(false)
  expect([isRestNote("Rest of the freight for CerviCloud Pillow 180", "freight"), isRestNote(null, "freight")]).toEqual([true, false])
})

it("says before a shipment is removed what goes with it", () => {
  expect(REMOVE_SHIPMENT).toBe(
    "Remove this shipment? It deletes the shipment and all its bills, the paid ones too. A paid bill that is not in the balance yet is then no longer counted, so the plan would show more money than you have. Stock does not change, because it never arrived.",
  )
})

describe("rupiahText", () => {
  it.each([
    ["30.000.000", "30000000"], [" Rp 30,000,000 ", "30000000"], ["Rp30000000", "30000000"], ["0", "0"],
    // Left as typed, so that the save refuses it rather than reads it as another amount.
    ["", ""], ["30.5", "30.5"], ["30M", "30M"], ["5-", "5-"], ["--5", "--5"], ["-", "-"], ["-30.5", "-30.5"],
    // An overdrawn account.
    ["-5", "-5"], ["-5.000.000", "-5000000"], ["-Rp 5.000.000", "-5000000"], ["Rp -5.000.000", "-5000000"], ["− 5,000,000", "-5000000"], ["-0", "0"],
  ])("reads %j as %j", (typed, text) => expect(rupiahText(typed)).toBe(text))
})

describe("missedTransferText", () => {
  it("names a transfer that came after the balance", () => {
    expect(missedTransferText({ date: "2027-01-04", amount: 12_600_000 }, "2027-01-05")).toBe(
      "The Jan 4 transfer (about Rp 12.6M) came after you typed the balance, so this plan does not count it.",
    )
  })

  it("does not say that today's has come", () => {
    expect(missedTransferText({ date: "2027-01-04", amount: 12_600_000 }, "2027-01-04")).toBe(
      "Today's transfer (about Rp 12.6M) is not in the balance you typed. Update the balance once it arrives.",
    )
  })
})

describe("balanceHelp", () => {
  const last = { amount: 13_000_000, on: "2027-01-01" }

  it("asks for every payment and shows the last balance", () => {
    expect(balanceHelp({ last: null, nextTransferOn: "2027-01-04", today: "2027-01-03" })).toBe("Include every bill you have paid so far. If the account is overdrawn, start with a minus.")
    expect(plain(balanceHelp({ last, nextTransferOn: null, today: "2027-01-03" }))).toBe(
      "Include every bill you have paid so far. If the account is overdrawn, start with a minus. Last typed in: Rp 13.000.000 on Jan 1.",
    )
  })

  it("asks to wait for the money on a transfer day", () => {
    expect(balanceHelp({ last: null, nextTransferOn: "2027-01-04", today: "2027-01-04" })).toBe(
      "Today is a transfer day: enter the balance after the transfer has arrived. Include every bill you have paid so far. If the account is overdrawn, start with a minus.",
    )
  })
})

describe("costHelp", () => {
  const bill = (isEstimate: boolean, hasInvoice = false) => ({ amount: 2_520_000, isEstimate, hasInvoice })
  const freight = "for freight only. Local packaging is a separate bill."
  const packaging = "for local packaging only. Freight is a separate bill."

  it("gives the exact amount and the one part it covers", () => {
    expect(plain(costHelp("freight", bill(true)))).toBe(`Estimated Rp 2.520.000, ${freight}`)
    expect(plain(costHelp("freight", bill(false)))).toBe(`Recorded Rp 2.520.000, ${freight}`)
    expect(plain(costHelp("freight", bill(false, true)))).toBe(`Invoice Rp 2.520.000, ${freight}`)
    expect(plain(costHelp("packaging", bill(true)))).toBe(`Estimated Rp 2.520.000, ${packaging}`)
  })

  it("says what to enter when nothing is recorded", () => {
    expect(costHelp("freight", null)).toBe("Enter freight only. Local packaging is a separate bill.")
    expect(costHelp("packaging", null)).toBe("Enter local packaging only. Freight is a separate bill.")
  })
})

it("says why an estimate was not brought up to date", () => {
  expect(notUpdatedText({ missing: ["CerviCloud Case has no packaging cost", "Natindo has no rate for Umum"] })).toBe(
    "Amount not updated: CerviCloud Case has no packaging cost. Natindo has no rate for Umum.",
  )
  expect(plain(notUpdatedText({ now: 3_000_000 }))).toBe("Amount not updated: the costs in Settings now give Rp 3.000.000.")
  expect(notUpdatedText({ checkPaid: true })).toBe("This amount is an estimate. Check that it is what you paid.")
  expect(notUpdatedText({ missing: ["Air freight is not calculated. Type the forwarder's bill"] })).toBe(
    "Amount not updated: Air freight is not calculated. Type the forwarder's bill.",
  )
})

it("says how a planned order is recorded", () => {
  expect(LOG_ORDER_NOTE).toBe("Log it after you order. It is recorded as ordered and paid today.")
})

describe("an order or a receipt that did not go through", () => {
  it("says an order was not saved only when the server said so", () => {
    expect(orderFailureText("Missing product cost.", "Calmi 600")).toBe("The order from the plan (Calmi 600) was not saved. Missing product cost.")
    expect(orderFailureText("Missing product cost.", null)).toBe("Missing product cost.")
  })

  it("asks to check first when no answer came back", () => {
    const check = "No answer came back. Refresh the page and check before logging it again."
    expect(orderFailureText(null, "Calmi 600")).toBe(`The order from the plan (Calmi 600) may not have been saved. ${check}`)
    expect(orderFailureText(null, null)).toBe(`This order may not have been saved. ${check}`)
  })

  it("asks to check a receipt that got no answer", () => {
    expect(ARRIVAL_NO_ANSWER).toBe("No answer came back. Refresh the page to see if it was received.")
  })
})

describe("forwarderChangeText", () => {
  const text = (bill: { isEstimate?: boolean; isDisputed?: boolean }, result: Parameters<typeof forwarderChangeText>[2]) =>
    plain(forwarderChangeText("MTE", { amount: 5_000, isEstimate: false, isDisputed: false, ...bill }, result))
  const unknown = { amount: null, missing: ["MTE has no rate for Umum"] }

  it("says what saving another forwarder does", () => {
    expect(text({ isEstimate: true }, { amount: 4_000 })).toBe("Freight with MTE: Rp 4.000. The estimate becomes this amount.")
    expect(text({}, { amount: 4_000 })).toBe("Freight with MTE: Rp 4.000. The amount above stays.")
  })

  it("names what is missing and the amount that stays counted", () => {
    expect(text({ isEstimate: true }, unknown)).toBe("Freight with MTE is not known: MTE has no rate for Umum. The plan keeps Rp 5.000 set aside.")
    expect(text({}, unknown)).toBe("Freight with MTE is not known: MTE has no rate for Umum. The amount above stays, but it cannot be checked.")
  })

  it("says which amount is counted while the bill is disputed", () => {
    expect(text({ isDisputed: true }, { amount: 4_000 })).toBe("Freight with MTE: Rp 4.000. The plan counts the billed Rp 5.000.")
    expect(text({ isDisputed: true }, { amount: 6_000 })).toBe("Freight with MTE: Rp 6.000. The plan counts the calculated Rp 6.000.")
    expect(text({ isDisputed: true }, unknown)).toBe("Freight with MTE is not known: MTE has no rate for Umum. The plan counts the billed Rp 5.000.")
  })
})

describe("productLabel", () => {
  it.each([
    ["CalmiCloud Earplug White", "White", "CalmiCloud Earplug White"],
    ["CalmiCloud Earplug White", "  white ", "CalmiCloud Earplug White"],
    ["Lumi  Dark Blue Mask", "dark  blue", "Lumi  Dark Blue Mask"],
    ["CalmiCloud Earplug (White)", "White", "CalmiCloud Earplug (White)"],
    ["CerviCloud Pillow", "Standard", "CerviCloud Pillow"],
    ["CerviCloud Pillow", " STANDARD", "CerviCloud Pillow"],
    ["CerviCloud Pillow", null, "CerviCloud Pillow"],
    ["CerviCloud Pillow", " ", "CerviCloud Pillow"],
    ["Lumi Sleep Mask", "Black", "Lumi Sleep Mask · Black"],
    // Only a part of a word.
    ["Lumi Redwood Mask", "Red", "Lumi Redwood Mask · Red"],
  ])("calls %j in %j %j", (name, variant, label) => expect(productLabel(name, variant)).toBe(label))
})
