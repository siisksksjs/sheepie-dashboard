import { describe, expect, it } from "vitest"

import { addDays } from "@/lib/grow/dates"

import { boxFreight, freightBox, freightCost, type FreightProduct } from "./freight"
import { earliestArrival, freeMoney, orderDates, planRestock, stockoutsWithoutOrders, type PlanInput, type PlanResult } from "./plan"
import { sampleShop } from "./plan-fixture"

const M = 1_000_000
const first = (sku: string, r: PlanResult) => r.orders.find((o) => o.sku === sku)

/** Five planned products: the sample's four and a second Calmi colour. */
function withSecondCalmi(input: PlanInput): PlanInput {
  input.products.push({ ...input.products[3], sku: "Calmi-002", stock: 50, incoming: [] })
  return input
}

describe("orderDates", () => {
  it("stops a week before the factory closes and starts again the day after", () => {
    const dates = orderDates(sampleShop(30 * M))
    expect(dates).toContain("2027-01-20")
    expect(dates).toContain("2027-02-22")
    expect(dates.filter((d) => d >= "2027-01-21" && d <= "2027-02-21")).toEqual([])
  })
})

describe("earliestArrival", () => {
  it("is the first order date plus shipping, put off by a delivery stop", () => {
    const input = sampleShop(30 * M)
    expect(earliestArrival(input)).toBe("2027-02-01")
    // The factory is about to close, so the first order leaves on 22 February.
    expect(earliestArrival({ ...input, today: "2027-01-25" })).toBe("2027-04-04")
    expect(earliestArrival({ ...input, today: "2027-01-27", closures: [input.closures[1]] })).toBe("2027-03-16")
  })
})

describe("stockoutsWithoutOrders", () => {
  it("finds the gaps the plan finds when it places no order", () => {
    const input = withSecondCalmi(sampleShop(0, 0, 0))
    const plan = planRestock(input)
    expect(plan.orders).toEqual([])
    expect(plan.stockouts.length).toBeGreaterThan(3)
    expect(stockoutsWithoutOrders(input, input.products)).toEqual(plan.stockouts)
  })

  it("needs no costs, and finds nothing for a product that does not sell", () => {
    const quiet = { sku: "Cozy-001", name: "Cozy", stock: 0, dailySales: 0, incoming: [] }
    expect(stockoutsWithoutOrders(sampleShop(0), [quiet, { ...quiet, sku: "Case", stock: 10, dailySales: 1, incoming: [{ date: "2027-01-05", quantity: 200 }] }])).toEqual([
      { sku: "Case", from: "2027-01-02", to: "2027-01-04", days: 3 },
    ])
  })
})

describe("planRestock", () => {
  it.each([
    [33, "2026-12-22", 100, 16.3],
    [30, "2026-12-22", 90, 21.0],
    [25, "2027-01-04", 80, 25.6],
    [20, "2027-01-04", 80, 29.2],
    [10, "2027-01-18", 80, 51.3],
  ])("with Rp %iM orders Cervi on %s", (start, date, quantity, lost) => {
    const result = planRestock(sampleShop(start * M))
    expect(first("Cervi-001", result)).toMatchObject({ date, quantity })
    expect(result.lostProfit / M).toBeLessThanOrEqual(lost + 0.5)
  })

  it("never does worse with more money", () => {
    const lost = [10, 15, 20, 25, 30, 33, 40].map((m) => planRestock(sampleShop(m * M)).lostProfit)
    lost.slice(1).forEach((value, i) => expect(value).toBeLessThanOrEqual(lost[i] + 0.3 * M))
  })

  it("gives the same plan every time", () => {
    expect(planRestock(sampleShop(30 * M))).toEqual(planRestock(sampleShop(30 * M)))
  })

  it("orders over 200 Cervi when it sells fast and there is money", () => {
    const input = sampleShop(90 * M, 10_000_000, 1_300_000)
    input.products[0].dailySales = 3.5
    expect(planRestock(input).orders.some((o) => o.sku === "Cervi-001" && o.quantity === 210)).toBe(true)
  })

  it.each([30, 45, 60, 90])("does not repeat an order for the same day once it is logged, with Rp %iM", (start) => {
    const input = sampleShop(start * M)
    const { orders: [order] } = planRestock(input)
    expect(order.date).toBe(input.today)
    const logged = {
      ...input, balance: input.balance - order.supplierAmount,
      payments: [...input.payments, { date: order.packagingOn, amount: order.packagingAmount }, { date: order.freightOn, amount: order.freightAmount }],
      products: input.products.map((p) =>
        p.sku === order.sku ? { ...p, incoming: [...p.incoming, { date: order.arrivesOn, quantity: order.quantity }] } : p),
    }
    const repeated = planRestock(logged).orders.filter(({ date, sku }) => date === input.today && sku === order.sku)
    expect(repeated).toEqual([])
  })

  it("counts an earlier order that a delivery stop lands on the same day", () => {
    const input = sampleShop(200 * M)
    // Too much for an order of today, too little for the whole time after the stop.
    input.products = [{ ...input.products[0], stock: 180 }]
    // Ordered on 29 January and 1 February, both would land in the stop.
    input.transfers = ["2027-01-29", "2027-02-01"].map((date) => ({ date, amount: M }))
    input.closures = input.closures.filter(({ kind }) => kind === "delivery_closed")
    const landing = planRestock(input).orders.filter(({ arrivesOn }) => arrivesOn === "2027-03-16")
    expect(landing).toHaveLength(1)
  })

  it("only suggests whole cartons at or above the minimum", () => {
    const input = sampleShop(33 * M)
    const { orders } = planRestock(input)
    expect(orders.length).toBeGreaterThan(0)
    for (const order of orders) {
      const p = input.products.find((x) => x.sku === order.sku)!
      expect(order.quantity % p.cartonSize).toBe(0)
      expect(order.quantity).toBeGreaterThanOrEqual(p.minQuantity)
    }
  })

  it("moves an arrival past the days nothing is delivered", () => {
    const fixed = { date: "2027-01-28", sku: "Cervi-001", quantity: 80 }
    const result = planRestock({ ...sampleShop(30 * M), fixed })
    expect(result.orders).toContainEqual(expect.objectContaining({ ...fixed, arrivesOn: "2027-03-16" }))
  })

  describe("pays for an order in three parts", () => {
    const fixed = { date: "2026-12-22", sku: "Cervi-001", quantity: 90 }
    /** Only the typed order and the opening balance move the money. */
    const run = (days: Partial<PlanInput>, today = "2026-12-22") => {
      const input = sampleShop(60 * M)
      return planRestock({
        ...input, today, products: [{ ...input.products[0], dailySales: 0 }], transfers: [], payments: [],
        fixed: { ...fixed, date: today }, ...days,
      })
    }
    /** Every day the balance falls, and by how much. */
    const paid = ({ balances }: PlanResult) =>
      balances.flatMap(({ date, balance }, i) => {
        const fell = (i === 0 ? 60 * M : balances[i - 1].balance) - balance
        return fell === 0 ? [] : [[date, fell]]
      })

    it("packaging before the goods land, freight some days after", () => {
      const result = run({ packagingDays: 25, freightDays: 10 })
      expect(result.orders).toEqual([{
        ...fixed, arrivesOn: "2027-02-01", supplierAmount: 18_000_000,
        packagingAmount: 2_700_000, packagingOn: "2027-01-16", freightAmount: 2_520_000, freightOn: "2027-02-11",
      }])
      expect(paid(result)).toEqual([["2026-12-22", 18_000_000], ["2027-01-16", 2_700_000], ["2027-02-11", 2_520_000]])
    })

    it("packaging no later than the day the goods land", () => {
      const result = run({ packagingDays: 60, freightDays: 0 })
      expect(result.orders[0]).toMatchObject({ packagingOn: "2027-02-01", freightOn: "2027-02-01" })
      expect(paid(result)).toEqual([["2026-12-22", 18_000_000], ["2027-02-01", 5_220_000]])
    })

    it("freight from the day a delivery stop lets the goods land", () => {
      const result = run({ packagingDays: 25, freightDays: 3 }, "2027-01-28")
      expect(result.orders[0]).toMatchObject({ arrivesOn: "2027-03-16", packagingOn: "2027-02-22", freightOn: "2027-03-19" })
    })

    it("in whole rupiah, though a piece's share of a box is not", () => {
      const input = sampleShop(60 * M)
      const calmi = { ...input.products[3], dailySales: 0, freightBox: { cost: 0.055125 * 3_500_000, pieces: 600, varies: true } }
      const result = run({ products: [calmi], fixed: { ...fixed, sku: "Calmi", quantity: 600 }, packagingDays: 25, freightDays: 0 })
      expect(result.orders[0].freightAmount).toBe(192_938)
      expect(paid(result).at(-1)).toEqual(["2027-02-01", 192_938])
    })

    const umum = (category: string, pieces: number, [lengthCm, widthCm, heightCm]: number[], boxVaries = false): FreightProduct =>
      ({ sku: "Boxed", category, box: { pieces, lengthCm, widthCm, heightCm }, boxVaries, shipsInside: false })
    const RATES = [
      { forwarder: "Antara", category: "Umum", ratePerM3: 3_500_000 }, { forwarder: "Antara", category: "Semi Garment", ratePerM3: 4_500_000 },
    ]
    const cozy = umum("Umum", 20, [60, 40, 50])
    const lumi = umum("Semi Garment", 80, [55, 35, 25])
    const calmi = umum("Umum", 600, [45, 35, 35], true)
    const typedOrder = (product: FreightProduct, quantity: number, carton = 1) => {
      const box = freightBox(product, "Antara", RATES)!
      const planned = { ...sampleShop(0).products[0], sku: "Boxed", dailySales: 0, freightBox: box, cartonSize: carton, minQuantity: carton }
      return run({ products: [planned], fixed: { date: "2026-12-22", sku: "Boxed", quantity } }).orders[0]
    }

    it.each([[cozy, 25, 840_000], [cozy, 50, 1_260_000], [lumi, 120, 433_125], [calmi, 300, 96_469]])(
      "freight for whole boxes, also when the last one is not full (%#)", (product, quantity, amount) => {
        expect(typedOrder(product, quantity).freightAmount).toBe(amount)
      },
    )

    it("the same freight that the order gets once it is logged", () => {
      for (const product of [cozy, lumi, calmi]) {
        const box = freightBox(product, "Antara", RATES)!
        for (let quantity = 1; quantity <= 1_500; quantity++) {
          expect({ quantity, amount: boxFreight(quantity, box) })
            .toEqual({ quantity, amount: freightCost([{ sku: "Boxed", quantity }], "Antara", [product], RATES).amount })
        }
      }
    })

    it("the freight of whole boxes for the quantities it picks itself", () => {
      const box = freightBox(cozy, "Antara", RATES)!
      const input = sampleShop(60 * M)
      // Cartons of 10, boxes of 20: most orders leave a box part empty.
      const planned = { ...input.products[0], sku: "Boxed", freightBox: box, cartonSize: 10, minQuantity: 30, dailySales: 1.5 }
      const { orders } = planRestock({ ...input, products: [planned] })
      expect(orders.length).toBeGreaterThan(0)
      expect(orders.some(({ quantity }) => quantity % 20 !== 0)).toBe(true)
      for (const { quantity, freightAmount } of orders) {
        expect(freightAmount).toBe(freightCost([{ sku: "Boxed", quantity }], "Antara", [cozy], RATES).amount)
      }
    })

    it("a recorded bill too when it is due after the last day counted", () => {
      const { balances } = run({ fixed: undefined, products: [], payments: [{ date: "2027-12-01", amount: 2 * M }] })
      expect(balances.at(-1)!.balance).toBe(58 * M)
      expect(balances.at(-2)!.balance).toBe(60 * M)
    })

    it("also when a part falls due after the last day counted: that money is not free", () => {
      const result = run({ leadDays: 170, slowLeadDays: 170, packagingDays: 180, freightDays: 180 })
      expect(result.orders[0]).toMatchObject({ freightOn: "2027-12-07" })
      expect(result.balances.at(-1)!.balance).toBe(60 * M - 18_000_000 - 5_220_000)
    })
  })

  it("puts an order off when its packaging falls due before the money for it", () => {
    const input = { ...sampleShop(21.5 * M), payments: [], transfers: [{ date: "2027-01-20", amount: 10 * M }] }
    input.products = [input.products[0]]
    const order = (packagingDays: number) => first("Cervi-001", planRestock({ ...input, packagingDays }))
    // 100 cost 20.0M, then 3.0M of packaging: on landing, or already on 16 January.
    expect(order(999)).toMatchObject({ date: "2026-12-22", quantity: 100 })
    expect(order(25)).toMatchObject({ date: "2027-01-20", quantity: 100 })
  })

  it("still orders when an old bill has left the account short", () => {
    const result = planRestock(sampleShop(8 * M, 10 * M))
    expect(result.balances[0].balance).toBeLessThan(0)
    expect(first("Cervi-001", result)).toBeDefined()
    const after = result.balances.filter((b) => b.date >= result.orders[0].date)
    expect(Math.min(...after.map((b) => b.balance))).toBeGreaterThanOrEqual(0)
  })

  it("keeps a typed order even when the money is short", () => {
    const fixed = { date: "2026-12-22", sku: "Cervi-001", quantity: 90 }
    expect(planRestock({ ...sampleShop(5 * M), fixed }).orders[0]).toMatchObject(fixed)
  })

  it("breaks ties the same way whatever order the products come in", () => {
    // Found by random search: several plans lose exactly the same here.
    const input = sampleShop(32 * M, 8 * M, 600_000)
    input.products.push({ ...input.products[3], sku: "Calmi-002" })
    const rows: [number, number, number, string?, number?][] = [
      [160, 5.2, 209_444],
      [100, 2.8, 455_111, "2027-01-14", 80],
      [190, 2.3, 336_999],
      [40, 4.4, 254_999, "2027-01-17", 75],
      [200, 5, 173_666, "2027-02-01", 75],
    ]
    rows.forEach(([stock, dailySales, profitPerUnit, date, quantity], i) => {
      const incoming = date ? [{ date, quantity: quantity! }] : []
      Object.assign(input.products[i], { stock, dailySales, profitPerUnit, incoming })
    })
    const reversed = { ...input, products: [...input.products].reverse() }
    expect(planRestock(reversed).orders).toEqual(planRestock(input).orders)
  })

  it("treats negative stock as none", () => {
    const withStock = (stock: number) => {
      const input = sampleShop(30 * M)
      input.products[0].stock = stock
      return planRestock(input)
    }
    expect(withStock(-4)).toEqual(withStock(0))
  })

  it("still receives goods that were due by today", () => {
    const landing = (date: string) => {
      const input = sampleShop(30 * M)
      input.products[2].incoming = [{ date, quantity: 300 }]
      return planRestock(input)
    }
    expect(landing("2026-12-20")).toEqual(landing("2026-12-23"))
  })

  it("runs out sooner when demand rises", () => {
    const busy = sampleShop(30 * M)
    busy.closures.push({ name: "Sale", start: "2026-12-23", end: "2026-12-31", kind: "demand", upliftPercent: 100, confirmed: true })
    const firstOut = (r: PlanResult) => r.stockouts.find((s) => s.sku === "Cervi-001")!.from
    expect(firstOut(planRestock(busy)) < firstOut(planRestock(sampleShop(30 * M)))).toBe(true)
  })

  it.each([
    ["four", sampleShop(30 * M)],
    ["five", withSecondCalmi(sampleShop(40 * M))],
  ])("plans %s products in under a second", (_, input) => {
    const times = [0, 1, 2].map(() => {
      const start = performance.now()
      planRestock(input)
      return performance.now() - start
    })
    expect(Math.min(...times)).toBeLessThan(1000)
  })
})

describe("freeMoney", () => {
  const move = (date: string, amount: number) => ({ date, amount })
  const free = (balance: number, payments: PlanInput["payments"], transfers: PlanInput["transfers"], minBalance = 0) =>
    freeMoney({ ...sampleShop(balance), payments, transfers, minBalance })

  it("is what no later bill needs, from the first day there is some", () => {
    expect(free(10 * M, [move("2027-01-13", 4 * M)], [])).toEqual({ date: "2026-12-22", amount: 6 * M })
    // January's money goes to January's bills.
    expect(free(-8 * M, [move("2027-01-21", 15 * M)], [move("2027-01-01", 20 * M), move("2027-02-01", 25 * M)]))
      .toEqual({ date: "2027-02-01", amount: 22 * M })
    expect(free(3 * M, [], [move("2027-01-01", 5 * M)], 4 * M)).toEqual({ date: "2027-01-01", amount: 4 * M })
  })

  it("is nothing when the bills take it all, or when it comes after the last order day", () => {
    expect(free(-8 * M, [], [])).toBeNull()
    expect(free(0, [], [])).toBeNull()
    expect(free(0, [], [move("2027-05-01", 20 * M)])).toBeNull()
  })
})

describe("with one payment a month", () => {
  /** From 23 December, a share of the income arrives on each 1st, the first with what finance has counted. */
  function monthly(balance: number): PlanInput {
    const input = sampleShop(balance)
    const months: [string, number][] = [["2027-01-01", 0], ["2027-02-01", 31], ["2027-03-01", 28], ["2027-04-01", 31], ["2027-05-01", 30], ["2027-06-01", 31]]
    input.today = "2026-12-23"
    input.transfers = months.map(([date, days]) => ({ date, amount: days === 0 ? 19_000_000 : days * 800_000 }))
    return input
  }

  it("still tries the last day before the factory closes and the first one after", () => {
    expect(orderDates(monthly(0))).toEqual(["2026-12-23", "2027-01-01", "2027-01-20", "2027-02-22", "2027-03-01", "2027-03-26", "2027-04-06"])
  })

  it.each([-8_400_000, 0, 10 * M, 30 * M, 50 * M])("loses no more than one that may order every week (%i)", (balance) => {
    const input = monthly(balance)
    const weekly = { ...input, transfers: [...input.transfers, ...Array.from({ length: 17 }, (_, k) => ({ date: addDays(input.today, 7 * (k + 1)), amount: 0 }))] }
    expect(orderDates(weekly).length).toBeGreaterThan(orderDates(input).length)
    expect(planRestock(input).lostProfit).toBeLessThanOrEqual(planRestock(weekly).lostProfit + 0.3 * M)
  })

  it("places an order on the last day before the closure when that is best", () => {
    expect(planRestock(monthly(50 * M)).orders.some(({ date }) => date === "2027-01-20")).toBe(true)
  })
})
