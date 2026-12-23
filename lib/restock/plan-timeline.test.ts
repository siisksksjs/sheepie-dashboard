import { describe, expect, it } from "vitest"

import { expectedArrival } from "@/lib/grow/forecast"

import { planRestock, type PlanInput, type PlannedOrder, type PlanProduct, type PlanResult } from "./plan"
import { sampleShop } from "./plan-fixture"
import type { OtherProduct } from "./other-products"
import type { RestockPlanData } from "./plan-query"
import { arrivalText, isUrgent, nextOrderDay, orderReasons, outTexts, planAnswer, rowNote, shipmentArrivalText, statusText, timeline, timelineAt, timelineMonths } from "./plan-timeline"

const TODAY = "2026-12-23"
const percent = (days: number) => expect.closeTo((days / 120) * 100, 6)

const product = (sku: string, over: Partial<PlanProduct> = {}): PlanProduct => ({ ...sampleShop(0).products[3], sku, name: sku, stock: 25, incoming: [], ...over })
const planned = ({ date, sku, quantity }: PlannedOrder): PlanResult["orders"][number] => ({
  date, sku, quantity, supplierAmount: 1, packagingAmount: 1, packagingOn: date, freightAmount: 1, freightOn: date, arrivesOn: "2027-04-04",
})
const gap = (sku: string, from: string, to: string) => ({ sku, from, to, days: 1 })
const input = (products: PlanProduct[]): PlanInput => ({ ...sampleShop(0), today: TODAY, products })
const result = (stockouts: PlanResult["stockouts"], orders: PlannedOrder[] = []): PlanResult => ({ orders: orders.map(planned), balances: [], stockouts, lostProfit: 0 })
const rowOf = (item: PlanProduct, stockouts: PlanResult["stockouts"] = [], orders: PlannedOrder[] = []) => timeline(input([item]), result(stockouts, orders))[0]

describe("timeline", () => {
  it("starts at the left for a product that is out now", () => {
    const row = rowOf(product("Calmi", { stock: 0 }), [gap("Calmi", "2026-12-24", "2027-01-12")])
    expect(row).toMatchObject({ sku: "Calmi", stock: 0, daysLeft: 0 })
    expect(row.gaps).toEqual([{ from: "2026-12-24", to: "2027-01-12", start: 0, width: percent(21) }])
  })

  it("counts the days until the first gap", () => {
    const row = rowOf(product("Calmi"), [gap("Calmi", "2026-12-29", "2027-01-12"), gap("Calmi", "2027-03-01", "2027-03-02")])
    expect(row.daysLeft).toBe(6)
    expect(row.gaps.map(({ start, width }) => [start, width])).toEqual([[percent(6), percent(15)], [percent(68), percent(2)]])
    // A few pieces are left, too few for tomorrow.
    expect(rowOf(product("Calmi", { stock: 1 }), [gap("Calmi", "2026-12-24", "2027-01-12")])).toMatchObject({ daysLeft: 1, gaps: [{ start: percent(1) }] })
  })

  it("leaves out a gap after day 120 and cuts one that runs past it", () => {
    expect(rowOf(product("Calmi"), [gap("Calmi", "2027-04-23", "2027-05-01")])).toMatchObject({ daysLeft: null, gaps: [] })
    const { gaps, daysLeft } = rowOf(product("Calmi"), [gap("Calmi", "2027-04-10", "2027-05-01")])
    expect([gaps[0].to, gaps[0].start + gaps[0].width, daysLeft]).toEqual(["2027-05-01", expect.closeTo(100, 6), 108])
  })

  it("gives no end to a gap that nothing refills", () => {
    const { gaps } = rowOf(product("Calmi"), [gap("Calmi", "2026-12-29", "2027-06-05")])
    expect(gaps).toEqual([{ from: "2026-12-29", to: null, start: percent(6), width: percent(114) }])
  })

  it("marks what is on its way, and adds up what lands together", () => {
    const incoming = [{ date: "2027-01-20", quantity: 5 }, { date: "2027-01-14", quantity: 225 }, { date: "2027-01-14", quantity: 75 }, { date: "2027-01-15", quantity: 0 }]
    expect(rowOf(product("Calmi", { incoming })).arrivals).toEqual([
      { date: "2027-01-14", quantity: 300, at: percent(22) }, { date: "2027-01-20", quantity: 5, at: percent(28) },
    ])
  })

  it("keeps a late shipment apart: its day is a guess", () => {
    const incoming = [{ date: "2026-12-30", quantity: 600, late: true }, { date: "2026-12-30", quantity: 75, late: false }, { date: "2026-12-30", quantity: 20, late: true }]
    expect(rowOf(product("Calmi", { incoming })).arrivals).toEqual([
      { date: "2026-12-30", quantity: 620, at: percent(7), late: true }, { date: "2026-12-30", quantity: 75, at: percent(7), late: false },
    ])
  })

  it("says of goods the forwarder has delivered that they are not received yet, and moves nothing", () => {
    // Ordered 41 days or longer ago is late.
    const incoming = [{ date: "2026-12-30", quantity: 75, late: true }, { date: "2026-12-30", quantity: 600, late: true }, { date: "2027-01-15", quantity: 300, late: false }]
    const item = product("Calmi", { incoming })
    const row = (...delivered: { sku: string; orderDate: string; quantity: number }[]) => timeline(input([item]), result([]), [], delivered)[0]
    const plain = row()
    const late = { sku: "Calmi", orderDate: "2026-11-05", quantity: 75 }
    expect(row(late).arrivals).toEqual([
      { date: "2026-12-30", quantity: 75, at: percent(7), delivered: true }, { date: "2026-12-30", quantity: 600, at: percent(7), late: true }, plain.arrivals[1],
    ])
    expect(rowNote(row(late), TODAY)).toBe("25 in stock \u00b7 75 delivered, not received yet \u00b7 600 late, maybe Dec 30 \u00b7 300 arrive Jan 15")
    expect(row(late).arrivals.map((arrival) => arrivalText(arrival, TODAY))).toEqual([
      "75 are delivered, not received yet.", "600 are late. Dec 30 is only a guess.", "300 arrive around Jan 15.",
    ])
    expect(timelineAt(row(late), 7, TODAY, 1).lines).toEqual(["75 delivered, not received yet", "600 late, maybe Dec 30"])
    // One that is in time too.
    expect(rowNote(row({ sku: "Calmi", orderDate: "2026-12-05", quantity: 300 }), TODAY)).toContain("675 late, maybe Dec 30 \u00b7 300 delivered, not received yet")
    // Another product, another day or another quantity is not this shipment.
    expect(row({ ...late, sku: "Other" }, { ...late, orderDate: "2026-12-05" }, { ...late, quantity: 60 })).toEqual(plain)
  })

  it("lands what is due by today tomorrow, as the plan does", () => {
    const incoming = [{ date: "2026-12-20", quantity: 30 }, { date: TODAY, quantity: 10 }]
    expect(rowOf(product("Calmi", { incoming })).arrivals).toEqual([{ date: "2026-12-24", quantity: 40, at: percent(1) }])
  })

  it("keeps a product's own orders, with their place in the plan", () => {
    const orders = [
      { date: TODAY, sku: "Calmi", quantity: 75 }, { date: "2027-02-22", sku: "Other", quantity: 9 }, { date: "2027-02-22", sku: "Calmi", quantity: 300 },
    ]
    expect(rowOf(product("Calmi"), [], orders).orders).toEqual([
      { date: TODAY, quantity: 75, at: 0, index: 0 }, { date: "2027-02-22", quantity: 300, at: percent(61), index: 2 },
    ])
  })

  it("puts the first to run out on top, and those that do not last, by name", () => {
    const products = [product("D"), product("C"), product("B"), product("A")]
    const rows = timeline(input(products), result([gap("B", "2026-12-28", "2026-12-28"), gap("C", "2026-12-29", "2027-01-03"), gap("B", "2027-01-02", "2027-01-03")]))
    expect(rows.map(({ sku }) => sku)).toEqual(["B", "C", "A", "D"])
  })

  it("shows a product that is out now on top, also when goods land tomorrow", () => {
    const products = [product("A"), product("Out", { stock: 0, incoming: [{ date: TODAY, quantity: 500 }] })]
    const [first] = timeline(input(products), result([gap("A", "2026-12-25", "2027-01-03")]))
    expect(first).toMatchObject({ sku: "Out", daysLeft: 0, gaps: [{ from: TODAY, to: TODAY, start: 0, width: percent(1) }] })
  })

  it("counts how long stock and goods on their way last without the orders", () => {
    const lumi = product("Lumi", { stock: 380, dailySales: 6 })
    const order = (date: string, quantity = 600) => ({ date, sku: "Lumi", quantity })
    expect(rowOf(lumi, [], [order(TODAY)]).daysLeft).toBe(64)
    expect(rowOf({ ...lumi, incoming: [{ date: "2027-01-10", quantity: 60 }] }, [], [order("2027-01-04")]).daysLeft).toBe(74)
    // Later orders are not there either, and a gap that the plan leaves open comes later.
    expect(rowOf(lumi, [gap("Lumi", "2027-04-10", "2027-04-12")], [order(TODAY), order("2027-01-04")]).daysLeft).toBe(64)
    // Nothing runs out as far as the plan looks.
    expect(rowOf({ ...lumi, stock: 9_000 }, [], [order(TODAY)]).daysLeft).toBeNull()
  })

  it("follows a real plan", () => {
    const real = sampleShop(30_000_000)
    const rows = timeline(real, planRestock(real))
    expect(rows.map(({ sku, daysLeft }) => [sku, daysLeft])[0]).toEqual(["Calmi", 6])
    expect(rows).toHaveLength(4)
  })
})

describe("a product without orders", () => {
  const whyNot = { text: "No orders suggested: add its box size.", action: { label: "Add costs", opens: "products" as const } }
  const other = (over: Partial<OtherProduct> = {}): OtherProduct => ({
    sku: "Cozy", name: "Cozy", stock: 0, dailySales: 0, incoming: [], history: "new", whyNot, ...over,
  })
  const row = (over: Partial<OtherProduct> = {}) => timeline(input([]), result([]), [other(over)])[0]
  const arriving = [{ date: "2027-01-05", quantity: 40 }]

  it("shows its stock, arrivals and gaps by the sales it has", () => {
    const sells = row({ stock: 10, dailySales: 1, incoming: arriving, history: "sold" })
    expect(sells).toMatchObject({ daysLeft: 11, orders: [], whyNot, unsold: null, empty: 0 })
    expect(sells.gaps).toEqual([{ from: "2027-01-03", to: "2027-01-04", start: percent(11), width: percent(2) }, expect.objectContaining({ from: "2027-02-14", to: null })])
    expect(statusText(sells, TODAY)).toBe("11 days left")
    expect(rowNote(sells, TODAY)).toBe("10 in stock · 40 arrive Jan 5")
    expect(outTexts(sells, TODAY, null)[1]).toBe("Out from Feb 14. No order in this plan refills it.")
    expect(statusText(row({ stock: 500, dailySales: 1, history: "sold" }), TODAY)).toBe("Covered")
    expect(statusText(row({ dailySales: 1, history: "sold" }), TODAY)).toBe("Out now")
  })

  it("guesses nothing for one that has not sold yet", () => {
    const unsold = row({ incoming: arriving })
    expect(unsold).toMatchObject({ daysLeft: null, gaps: [], unsold: "new", empty: percent(13) })
    expect(isUrgent(unsold)).toBe(false)
    expect(statusText(unsold, TODAY)).toBe("Not in stock yet")
    expect(rowNote(unsold, TODAY)).toBe("0 in stock · 40 arrive Jan 5 · no sales yet")
    expect(outTexts(unsold, TODAY, null)).toEqual(["Not in stock yet. Without sales, nobody can say how long it will last."])
    expect([0, 12.9].map((day) => timelineAt(unsold, day, TODAY).lines)).toEqual([["Not in stock yet"], ["Not in stock yet"]])
    expect(timelineAt(unsold, 13, TODAY).lines).toEqual(["In stock from Jan 5, no sales yet"])
    expect(timelineAt(unsold, 13, TODAY, 1).lines).toEqual(["40 arrive Jan 5"])
    expect(row()).toMatchObject({ empty: 100 })
    expect(timelineAt(row(), 119, TODAY).lines).toEqual(["Not in stock yet"])
    // Beyond the line.
    expect(row({ incoming: [{ date: "2027-06-05", quantity: 5 }] })).toMatchObject({ empty: 100 })
  })

  it("tells one that was in stock before from a new one", () => {
    const stocked = row({ history: "stocked", stock: 90 })
    expect([statusText(stocked, TODAY), rowNote(stocked, TODAY)]).toEqual(["In stock", "90 in stock · no sales yet"])
    expect(timelineAt(stocked, 40, TODAY).lines).toEqual(["In stock, no sales yet"])
    expect(outTexts(stocked, TODAY, null)).toEqual(["In stock. Without sales, nobody can say how long it will last."])
    const sold = row({ history: "sold" })
    expect([statusText(sold, TODAY), rowNote(sold, TODAY)]).toEqual(["Out now", "0 in stock · no recent sales"])
    expect(timelineAt(sold, 40, TODAY).lines).toEqual(["Out of stock"])
    expect(outTexts(sold, TODAY, null)).toEqual(["Out of stock. Without recent sales, nobody can say how long new goods will last."])
  })

  it("stands among the others by urgency, and last without sales", () => {
    const rows = timeline(input([product("Planned"), product("Fine")]), result([gap("Planned", "2026-12-29", "2027-01-12")]), [
      other({ sku: "Unsold", name: "A" }), other({ sku: "Soon", name: "Z", stock: 3, dailySales: 1, history: "sold" }),
    ])
    expect(rows.map(({ sku }) => sku)).toEqual(["Soon", "Planned", "Fine", "Unsold"])
  })
})

describe("timelineAt", () => {
  const lines = (row: ReturnType<typeof rowOf>, day: number, reach?: number) => timelineAt(row, day, TODAY, reach).lines

  it("says what the stretch under the pointer is, on its first and its last day too", () => {
    const row = rowOf(product("Calmi"), [gap("Calmi", "2026-12-29", "2027-01-12"), gap("Calmi", "2027-03-01", "2027-03-01")])
    expect([0, 5].map((day) => lines(row, day))).toEqual(Array(2).fill(["In stock, Dec 23 to Dec 28"]))
    expect([6, 6.4, 20, 20.9].map((day) => lines(row, day))).toEqual(Array(4).fill(["Out of stock, Dec 29 to Jan 12 (15 days)"]))
    expect([21, 67.9].map((day) => lines(row, day))).toEqual(Array(2).fill(["In stock, Jan 13 to Feb 28"]))
    expect(lines(row, 68)).toEqual(["Out of stock, Mar 1 (1 day)"])
    // The line ends, not the stock.
    expect([69, 119, 120].map((day) => lines(row, day))).toEqual(Array(3).fill(["In stock, Mar 2 to Apr 21 or longer"]))
    expect(timelineAt(row, 42.7, TODAY).date).toBe("2027-02-03")
    expect(timelineAt(row, 120, TODAY).date).toBe("2027-04-21")
  })

  it("counts an empty shelf from today, as the bar does", () => {
    expect(lines(rowOf(product("Calmi", { stock: 0 }), [gap("Calmi", "2026-12-24", "2027-01-12")]), 0)).toEqual(["Out of stock, Dec 23 to Jan 12 (21 days)"])
    expect(lines(rowOf(product("Calmi", { stock: 0 })), 0)).toEqual(["Out of stock, Dec 23 (1 day)"])
  })

  it("gives the real end of a gap that runs past the line, and none when nothing ends it", () => {
    expect(lines(rowOf(product("Calmi"), [gap("Calmi", "2027-04-10", "2027-05-01")]), 119)).toEqual(["Out of stock, Apr 10 to May 1 (22 days)"])
    expect(lines(rowOf(product("Calmi"), [gap("Calmi", "2026-12-29", "2027-06-05")]), 60)).toEqual(["Out of stock from Dec 29 on"])
  })

  it("ends with the gap that starts on the last day of all", () => {
    const other: OtherProduct = {
      sku: "Cozy", name: "Cozy", stock: 119, dailySales: 1, incoming: [], history: "sold", whyNot: { text: "", action: null },
    }
    const row = timeline(input([]), result([]), [other])[0]
    expect(row).toMatchObject({ daysLeft: 120, gaps: [{ from: "2027-04-22", to: null, start: 100, width: 0 }] })
    expect([0, 119, 119.9].map((day) => lines(row, day))).toEqual(Array(3).fill(["In stock, Dec 23 to Apr 21"]))
    expect(timelineAt(row, 120, TODAY)).toEqual({ day: 120, date: "2027-04-22", lines: ["Out of stock from Apr 22 on"] })

    const planned = rowOf(product("Calmi"), [gap("Calmi", "2027-04-22", "2027-04-30")])
    expect(lines(planned, 119)).toEqual(["In stock, Dec 23 to Apr 21"])
    expect(lines(planned, 120)).toEqual(["Out of stock, Apr 22 to Apr 30 (9 days)"])
  })

  it("names the marks near the pointer instead, by day", () => {
    const incoming = [{ date: "2027-01-14", quantity: 300 }, { date: "2026-12-30", quantity: 1_200, late: true }]
    const orders = [{ date: TODAY, sku: "Calmi", quantity: 75 }, { date: "2027-01-16", sku: "Calmi", quantity: 300 }]
    const row = rowOf(product("Calmi", { incoming }), [], orders)
    expect(lines(row, 7.2, 0.5)).toEqual(["1.200 late, maybe Dec 30"])
    expect(lines(row, 23, 1)).toEqual(["300 arrive Jan 14", "Order 300 on Jan 16"])
    expect(lines(row, 1, 1)).toEqual(["Order 75 today"])
    expect(lines(row, 23, 0.5)).toEqual(["In stock, Dec 23 to Apr 21 or longer"])
  })

  it("puts the day on the mark it names, and leaves it at the pointer between two", () => {
    const row = rowOf(product("Calmi", { incoming: [{ date: "2027-01-14", quantity: 300 }] }), [], [{ date: "2027-01-16", sku: "Calmi", quantity: 300 }])
    expect(timelineAt(row, 19.4, TODAY, 3)).toMatchObject({ day: 22, date: "2027-01-14" })
    expect(timelineAt(row, 23.4, TODAY, 3)).toMatchObject({ day: 23.4, date: "2027-01-15" })
    expect(timelineAt(row, 19.4, TODAY)).toMatchObject({ day: 19.4, date: "2027-01-11" })
    // An order on the last day of all, where the line ends.
    const last = rowOf(product("Calmi"), [], [{ date: "2027-04-22", sku: "Calmi", quantity: 9 }])
    expect(timelineAt(last, 119, TODAY, 3)).toEqual({ day: 120, date: "2027-04-22", lines: ["Order 9 on Apr 22"] })
  })

  it("does not name goods that land after the line, which have no mark", () => {
    const row = rowOf(product("Calmi", { incoming: [{ date: "2027-04-23", quantity: 9 }] }))
    expect(lines(row, 120, 3)).toEqual(["In stock, Dec 23 to Apr 21 or longer"])
  })

  it("agrees with the drawn bar on every day of a real plan", () => {
    const plan = { ...sampleShop(40_000_000), today: TODAY }
    for (const row of timeline(plan, planRestock(plan))) {
      for (let day = 0; day < 120; day++) {
        // The middle of the day, as far along the line as it is drawn.
        const at = ((day + 0.5) / 120) * 100
        const isDrawnOut = row.gaps.some(({ start, width }) => at > start && at < start + width)
        expect([row.sku, day, lines(row, day)[0].startsWith("Out of stock")]).toEqual([row.sku, day, isDrawnOut])
      }
    }
  })
})

describe("shipmentArrivalText", () => {
  const plan = { input: input([]) }
  const DAYS = { [TODAY]: "Feb 2", "2026-12-10": "Jan 20", "2026-11-12": "Dec 24", "2026-11-13": "Dec 24" }

  it("gives the same day as the plan", () => {
    for (const [orderDate, day] of Object.entries(DAYS)) {
      expect(shipmentArrivalText(orderDate, plan)).toBe(`arrives around ${day}`)
      const { expected, late } = expectedArrival(orderDate, plan.input.leadDays, TODAY)
      expect(rowNote(rowOf(product("Calmi", { incoming: [{ date: expected, quantity: 5, late }] })), TODAY)).toContain(`5 arrive ${day}`)
    }
  })

  it("says that the day of a late one is a guess", () => {
    expect(shipmentArrivalText("2026-11-01", plan)).toBe("late, Dec 30 is only a guess")
  })

  it("says nothing without a plan", () => {
    expect([shipmentArrivalText("2026-12-10", null), shipmentArrivalText("2026-12-10", undefined), shipmentArrivalText("2026-12-10", { input: null })]).toEqual([null, null, null])
  })
})

describe("timelineMonths", () => {
  it("puts a label where each month begins", () => {
    // Jan 1 is too close for the rest of December to have one.
    expect(timelineMonths(TODAY)).toEqual([
      { label: "Jan", at: percent(9) }, { label: "Feb", at: percent(40) }, { label: "Mar", at: percent(68) }, { label: "Apr", at: percent(99) },
    ])
  })

  it("starts with this month when there is room, and ends before the edge", () => {
    expect(timelineMonths("2027-01-05").map(({ label, at }) => [label, at])).toEqual([["Jan", 0], ["Feb", percent(27)], ["Mar", percent(55)], ["Apr", percent(86)]])
    expect(timelineMonths("2027-01-01")[0]).toEqual({ label: "Jan", at: 0 })
  })
})

describe("the words of a row", () => {
  const status = (stock: number, stockouts: PlanResult["stockouts"]) => {
    const row = rowOf(product("Calmi", { stock }), stockouts)
    return [statusText(row, TODAY), isUrgent(row)]
  }

  it("says how long the stock lasts", () => {
    expect(status(0, [gap("Calmi", "2026-12-24", "2027-01-12")])).toEqual(["Out now", true])
    expect(status(1, [gap("Calmi", "2026-12-24", "2027-01-12")])).toEqual(["1 day left", true])
    expect(status(25, [gap("Calmi", "2026-12-29", "2027-01-12")])).toEqual(["6 days left", true])
    expect(status(25, [gap("Calmi", "2027-01-22", "2027-01-30")])).toEqual(["30 days left", true])
    expect(status(25, [gap("Calmi", "2027-01-23", "2027-01-30")])).toEqual(["31 days left", false])
    expect(status(25, [])).toEqual(["Covered", false])
  })

  it("calls a product covered only when nothing is ordered for it", () => {
    const lumi = product("Lumi", { stock: 380, dailySales: 6 })
    const texts = (item: PlanProduct, date: string, stockouts: PlanResult["stockouts"] = []) => {
      const row = rowOf(item, stockouts, [{ date, sku: "Lumi", quantity: 600 }])
      return [statusText(row, TODAY), rowNote(row, TODAY), outTexts(row, TODAY, null).join(" ")]
    }
    expect(texts(lumi, "2027-01-04")).toEqual([
      "64 days left", "380 in stock · order 600 on Jan 4", "In stock for the next 120 days with the planned orders. Without them, 64 days left.",
    ])
    expect(texts(lumi, TODAY)).toEqual([
      "Order today", "380 in stock, 64 days left · order 600 today", "In stock for the next 120 days with the planned orders. Without them, 64 days left.",
    ])
    expect(texts({ ...lumi, stock: 9_000 }, "2027-01-04")).toEqual([
      "Over 120 days left", "9.000 in stock · order 600 on Jan 4", "In stock for the next 120 days with the planned orders.",
    ])
    expect(texts({ ...lumi, stock: 0 }, TODAY, [gap("Lumi", "2026-12-24", "2027-02-01")])).toEqual([
      "Out now, order today", "0 in stock · order 600 today", "Out until Feb 1.",
    ])
    expect(texts({ ...lumi, stock: 36 }, TODAY, [gap("Lumi", "2026-12-30", "2027-02-01")])).toEqual([
      "Order today", "36 in stock, 7 days left · order 600 today", "Out Dec 30 – Feb 1.",
    ])
  })

  it("says that a late shipment's day is a guess", () => {
    const row = rowOf(product("Calmi", { incoming: [{ date: "2026-12-30", quantity: 1_500, late: true }, { date: "2027-01-14", quantity: 300 }] }))
    expect(rowNote(row, TODAY)).toBe("25 in stock · 1.500 late, maybe Dec 30 · 300 arrive Jan 14")
    expect(row.arrivals.map((arrival) => arrivalText(arrival, TODAY))).toEqual(["1.500 are late. Dec 30 is only a guess.", "300 arrive around Jan 14."])
  })

  it("sums up stock, arrivals and the next order", () => {
    const note = (item: PlanProduct, orders: PlannedOrder[] = []) => rowNote(rowOf(item, [], orders), TODAY)
    const calmi = product("Calmi", { incoming: [{ date: "2027-01-14", quantity: 300 }] })
    expect(note(calmi, [{ date: "2027-02-22", sku: "Calmi", quantity: 300 }])).toBe("25 in stock · 300 arrive Jan 14 · order 300 on Feb 22")
    expect(note(product("Calmi", { stock: 1_200 }), [
      { date: TODAY, sku: "Calmi", quantity: 150 }, { date: "2027-02-22", sku: "Calmi", quantity: 300 },
    ])).toBe("1.200 in stock · order 150 today")
    expect(note(product("Calmi", { stock: 0 }))).toBe("0 in stock")
  })

  it("tells the gaps, also when goods land tomorrow", () => {
    const texts = (stock: number, stockouts: PlanResult["stockouts"], earliest: string | null = null) =>
      outTexts(rowOf(product("Calmi", { stock }), stockouts), TODAY, earliest)
    expect(texts(25, [])).toEqual(["In stock for the next 120 days."])
    expect(texts(0, [])).toEqual(["Out now. The next goods land tomorrow."])
    expect(texts(0, [gap("Calmi", "2026-12-24", "2027-01-12"), gap("Calmi", "2027-03-01", "2027-06-05")], "2027-02-02")).toEqual([
      "Out until Jan 12. A new sea order cannot arrive sooner.", "Out from Mar 1. No order in this plan refills it.",
    ])
  })
})

describe("orderReasons", () => {
  const lumi = product("Lumi", { stock: 380, dailySales: 6 })
  const reasons = (orders: PlannedOrder[], item = lumi) => orderReasons({ ...input([item]), closures: [], balance: 1e9 }, result([], orders))

  it("says when each product would run out", () => {
    expect(reasons([{ date: TODAY, sku: "Lumi", quantity: 600 }])[0]).toMatch(/^Runs out Feb 25\./)
    expect(reasons([{ date: TODAY, sku: "Lumi", quantity: 600 }], { ...lumi, stock: 0 })[0]).toMatch(/^Out of stock now\./)
  })

  it("says that an order is there for slow shipping", () => {
    // The second one lands Feb 24 at 41 days, just in time, and Mar 2 at 47.
    const orders = [{ date: TODAY, sku: "Lumi", quantity: 600 }, { date: "2027-01-14", sku: "Lumi", quantity: 1_200 }]
    expect(reasons(orders)[0]).toBe("In case shipping is slow: if it takes 47 days, stock runs out Feb 25.")
  })

  it("does not name a far day when slow shipping would empty the shelf much sooner", () => {
    // The second order is smaller, so without the first one the stock also ends in May.
    const orders = [{ date: TODAY, sku: "Lumi", quantity: 600 }, { date: "2027-01-14", sku: "Lumi", quantity: 400 }]
    expect(reasons(orders)[0]).toBe("In case shipping is slow: if it takes 47 days, stock runs out Feb 25.")
  })

  it("also says what such an order waits for", () => {
    const orders = [{ date: "2027-01-15", sku: "Lumi", quantity: 600 }, { date: "2027-01-17", sku: "Lumi", quantity: 1_200 }]
    const first = (over: Partial<PlanInput>) =>
      orderReasons({ ...input([{ ...lumi, stock: 400 }]), closures: [], balance: 1e9, payments: [], ...over }, result([], orders))[0]
    const slow = "In case shipping is slow: if it takes 47 days, stock runs out Mar 1."
    expect(first({ balance: 0, transfers: [{ date: "2027-01-15", amount: 1e9 }] })).toBe(`${slow} Waiting for money.`)
    const [cny] = sampleShop(0).closures
    expect(first({ closures: [{ ...cny, start: "2027-01-08", end: "2027-01-14" }] })).toBe(`${slow} Waiting for the factory to reopen.`)
  })

  it("invents no reason when slow shipping is none either", () => {
    expect(reasons([{ date: TODAY, sku: "Lumi", quantity: 600 }], { ...lumi, stock: 9_000 })).toEqual(["Stock would last without this order."])
  })
})

describe("nextOrderDay", () => {
  const names = { Calmi: "Calmi Blue", Lumi: "Lumi Blue" }
  const orders = [
    { date: "2027-02-22", sku: "Calmi", quantity: 300 }, { date: "2027-02-22", sku: "Lumi", quantity: 80 },
    { date: "2027-03-01", sku: "Lumi", quantity: 1200 }, { date: "2027-03-20", sku: "Calmi", quantity: 75 },
  ]

  it("lists every order of the first day, and the day after it in one line", () => {
    const plan = result([], orders)
    plan.orders = plan.orders.map((order, index) => ({ ...order, supplierAmount: 10 ** index }))
    expect(nextOrderDay(plan, names, TODAY)).toEqual({
      title: "Order on Feb 22",
      orders: [{ sku: "Calmi", name: "Calmi Blue", quantity: 300, supplierAmount: 1 }, { sku: "Lumi", name: "Lumi Blue", quantity: 80, supplierAmount: 10 }],
      supplierAmount: 11,
      then: "Then Mar 1: Lumi Blue 1.200",
    })
  })

  it("says today, and nothing of a second day when there is none", () => {
    const day = nextOrderDay(result([], [{ date: TODAY, sku: "New", quantity: 5 }]), names, TODAY)
    expect(day).toMatchObject({ title: "Order today", orders: [{ name: "New" }], then: null })
  })

  it("is empty without a plan or an order", () => {
    expect(nextOrderDay(null, names, TODAY)).toBeNull()
    expect(nextOrderDay(result([]), names, TODAY)).toBeNull()
  })
})

describe("planAnswer", () => {
  const settings = { manual_balance_on: null } as RestockPlanData["settings"]
  const names = { Calmi: "Calmi Blue", Lumi: "Lumi Blue", "Cervi-001": "CerviCloud Pillow" }
  const base = { ...sampleShop(30_000_000), today: TODAY, closures: [], payments: [], products: [product("Calmi"), product("Lumi")] }
  const source = { pocket: { source: "pocket", amount: 1, expensesThrough: TODAY }, manual: { source: "manual", amount: 1, asOf: TODAY } } as const
  const answer = (from: PlanInput | null, suggested: PlanResult | null, balance: RestockPlanData["balance"] = source.pocket, over = {}) =>
    planAnswer({ input: from, suggested, balance, names, settings: { ...settings, ...over } })

  it("names every order of today, and why", () => {
    const orders = [{ date: TODAY, sku: "Calmi", quantity: 300 }, { date: TODAY, sku: "Lumi", quantity: 80 }, { date: "2027-02-22", sku: "Lumi", quantity: 400 }]
    const from = { ...base, products: [product("Calmi", { stock: 400 }), product("Lumi", { stock: 250, dailySales: 5 })] }
    // Both run out after the order could land; Lumi first.
    expect(answer(from, result([], orders))).toEqual({ title: "Order today: Calmi Blue 300, Lumi Blue 80", why: "Lumi Blue runs out Feb 12.", tone: "act" })
    const none = { ...base, products: [product("Calmi", { stock: 100_000 }), product("Lumi", { stock: 100_000 })] }
    expect(answer(none, result([], orders)).why).toBeNull()
  })

  const later = [{ date: "2027-02-22", sku: "Calmi", quantity: 300 }, { date: "2027-02-22", sku: "Lumi", quantity: 80 }]

  it("gives the next order's day", () => {
    const { title, tone } = answer(base, result([], later))
    expect([title, tone]).toEqual(["Don't order now. Next order: Feb 22", "wait"])
  })

  it("says what the next order waits for", () => {
    const why = (from: PlanInput, orders = later) => answer(from, result([], orders)).why
    // Money for anything comes every two weeks.
    expect(why(base)).toBe("An earlier order would not help.")
    const factory = sampleShop(0).closures.slice(0, 1)
    expect(why({ ...base, closures: factory })).toBe("It waits for the factory to reopen.")

    const poor = { ...base, balance: 0, transfers: [{ date: "2027-02-01", amount: 25_000_000 }, { date: "2027-02-22", amount: 1 }] }
    expect(why({ ...poor, closures: factory, transfers: poor.transfers.slice(0, 1) })).toBe("There is no money for an order until Feb 1, when the factory is closed.")
    const onDay = { ...poor, transfers: [{ date: "2027-02-22", amount: 25_000_000 }] }
    expect(why(onDay)).toBe("There is no money for an order until Feb 22.")
    const little = { ...poor, transfers: [{ date: "2027-02-01", amount: 1_000 }, { date: "2027-02-22", amount: 25_000_000 }] }
    expect(why(little)).toBe("There is not enough money for it sooner.")
  })

  it("says why an order of today is there when its stock would last", () => {
    const orders = [{ date: TODAY, sku: "Lumi", quantity: 600 }, { date: "2027-01-14", sku: "Lumi", quantity: 1_200 }]
    expect(answer({ ...base, products: [product("Lumi", { stock: 380, dailySales: 6 })] }, result([], orders)).why).toBe(
      "In case shipping is slow: if it takes 47 days, Lumi Blue runs out Feb 25.",
    )
  })

  it("says that the factory is closed, and until when", () => {
    const on = (today: string) => {
      const from = { ...sampleShop(60_000_000), today, payments: [] }
      return answer(from, planRestock(from))
    }
    // Inside the closure.
    expect(on("2027-02-01")).toEqual({ title: "Don't order now. Next order: Feb 22", why: "The factory is closed until Feb 21.", tone: "wait" })
    expect(on("2027-02-21").why).toBe("The factory is closed until Feb 21.")
    expect(on("2027-04-03").why).toBe("The factory is closed until Apr 5.")
    // In the days before it that take no order any more.
    expect(on("2027-01-21").why).toBe("The factory takes no new orders before it closes on Jan 28. It is closed until Feb 21.")
  })

  it("names the closure and the money when the first order day after it is too soon", () => {
    const from = { ...sampleShop(0), today: "2027-02-01", payments: [], transfers: [{ date: "2027-03-01", amount: 90_000_000 }] }
    const orders = [{ date: "2027-03-01", sku: "Calmi", quantity: 300 }]
    expect(answer(from, result([], orders)).why).toBe("The factory is closed until Feb 21. There is no money for an order until Mar 1.")
    expect(answer({ ...from, balance: 90_000_000 }, result([], orders)).why).toBe("The factory is closed until Feb 21.")
  })

  it("says that the order waits for more money when some comes while the factory is closed", () => {
    const transfers = [{ date: "2027-02-05", amount: 1_000 }, { date: "2027-03-01", amount: 90_000_000 }]
    const orders = [{ date: "2027-03-01", sku: "Calmi", quantity: 300 }]
    const from = { ...sampleShop(0), payments: [], transfers }
    expect(answer({ ...from, today: "2027-02-01" }, result([], orders)).why).toBe("The factory is closed until Feb 21. After that, the next order waits for enough money.")
    // Before the closure too: the factory is open again long before that order.
    expect(answer({ ...from, today: TODAY }, result([], orders)).why).toBe("There is not enough money for it sooner.")
  })

  it("joins closures that leave no day to order between them", () => {
    const [cny] = sampleShop(0).closures
    const closures = [{ ...cny, name: "Audit", start: "2027-02-25", end: "2027-03-02" }, cny]
    expect(answer({ ...base, today: "2027-02-01", closures }, result([], [{ date: "2027-03-03", sku: "Calmi", quantity: 300 }])).why).toBe(
      "The factory is closed until Mar 2.",
    )
  })

  it("tells apart no need to order and no way to", () => {
    expect(answer(base, result([]))).toEqual({
      title: "Nothing to order in the next 120 days", why: "Your stock and the shipments on the way last long enough.", tone: "ok",
    })
    expect(answer(base, result([gap("Calmi", "2027-04-23", "2027-05-01")])).tone).toBe("ok")
    expect(answer(base, result([gap("Calmi", "2026-12-29", "2027-05-01")]))).toEqual({
      title: "No order fits in the next 120 days",
      why: "The Restock pocket cannot pay for one in time, or it would save too little to be worth it.",
      tone: "wait",
    })
    expect(answer({ ...base, products: [] }, result([])).title).toBe("No product can be planned yet")
  })

  it("asks for a balance when there is none", () => {
    expect(answer(null, null, null)).toEqual({ title: "Enter the stock account balance to get order dates", why: null, tone: "act" })
    expect(answer(null, null, null, { manual_balance_on: "2026-12-01" }).why).toBe("The last balance you typed is more than 7 days old.")
  })

  describe("when the bills cannot be paid", () => {
    const short = { ...base, balance: -8_400_000, transfers: [], payments: [{ date: TODAY, amount: 10_000_000 }, { date: "2026-12-29", amount: 2_000_000 }] }

    it("names the lowest balance and its day, whatever the plan says", () => {
      const why = "Bills take the pocket to -Rp 20.4M on Dec 29. Ask finance how to pay them."
      const gaps = [gap("Calmi", "2026-12-29", "2027-05-01")]
      for (const plan of [result([], later), result([]), result(gaps), result([], [{ ...later[0], date: TODAY }])]) expect(answer(short, plan).why).toBe(why)
      expect(answer({ ...short, products: [] }, result([])).why).toBe(why)
      expect(answer({ ...short, payments: short.payments.slice(0, 1) }, result([])).why).toBe("Bills take the pocket to -Rp 18.4M today. Ask finance how to pay them.")
    })

    it("is not at ease, even with nothing to order", () => {
      expect(answer(short, result([]))).toMatchObject({ title: "Nothing to order in the next 120 days", tone: "wait" })
      expect(answer(short, result([], [{ ...later[0], date: TODAY }])).tone).toBe("act")
    })

    it("asks to top up a typed balance", () => {
      expect(answer(short, result([]), source.manual).why).toBe("Bills take the stock account to -Rp 20.4M on Dec 29. Top up to pay them.")
    })

    it("does not call for help when they only take money that should stay", () => {
      expect(answer({ ...short, balance: 12_500_000, minBalance: 1_000_000 }, result([])).why).toBe(
        "Bills take the pocket to Rp 500K on Dec 29, below the Rp 1.0M to keep, but it can pay them.",
      )
    })

    it("does not blame bills for a balance that is low without them", () => {
      expect(answer({ ...short, payments: [] }, result([])).why).toBe("The pocket is at -Rp 8.4M today. The next money fills it first.")
      expect(answer({ ...short, payments: [], balance: 400_000, minBalance: 1_000_000 }, result([]), source.manual).why).toBe(
        "The stock account is at Rp 400K today, below the Rp 1.0M to keep. The next money fills it first.",
      )
    })
  })
})
