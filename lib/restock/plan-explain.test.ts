import { describe, expect, it } from "vitest"

import { boxFreight } from "./freight"
import {
  explainOrders, nearestQuantities, orderDates, planMonths, planRestock, shortfall,
  type PlanInput, type PlanResult,
} from "./plan"
import { sampleShop } from "./plan-fixture"

const M = 1_000_000

/** A plan as if the planner had made it, with just these orders. */
function handMade(input: PlanInput, date: string, sku: string, quantity: number): PlanResult {
  const p = input.products.find((x) => x.sku === sku)!
  const order = {
    date, sku, quantity, arrivesOn: date,
    supplierAmount: quantity * p.supplierCost, packagingAmount: quantity * p.packagingCost, packagingOn: date,
    freightAmount: boxFreight(quantity, p.freightBox), freightOn: date,
  }
  return { orders: [order], balances: [], stockouts: [], lostProfit: 0 }
}

describe("explainOrders", () => {
  it("says what the first order saves and why it cannot wait", () => {
    const input = sampleShop(30 * M)
    const result = planRestock(input)
    const reasons = explainOrders(input, result)

    expect(reasons).toHaveLength(result.orders.length)
    expect(["2027-01-17", "2027-01-18"]).toContain(reasons[0].runsOutOn)
    expect(reasons[0].lossIfLater).toBeGreaterThanOrEqual(8 * M)
    expect(reasons[0].lossIfLater).toBeLessThanOrEqual(11 * M)
    expect(reasons[0].waitingFor).toBeNull()
    for (const reason of reasons) expect(reason.lossIfLater).toBeGreaterThanOrEqual(0)
  })

  it("dates the gap each order is there to fill, not an older one", () => {
    const input = sampleShop(30 * M)
    const result = planRestock(input)
    const reasons = explainOrders(input, result)
    const at = (date: string, sku: string) => result.orders.findIndex((o) => o.date === date && o.sku === sku)

    const lumi = at("2027-03-01", "Lumi-001")
    expect(reasons[lumi].runsOutOn! > result.orders[lumi].arrivesOn).toBe(true)
    const cervi = reasons[at("2027-02-22", "Cervi-001")].runsOutOn!
    expect(cervi >= "2027-03-01" && cervi <= "2027-04-30").toBe(true)
  })

  it("says an order waits for money", () => {
    const input = sampleShop(20 * M)
    const result = planRestock(input)
    const cervi = result.orders.findIndex((o) => o.sku === "Cervi-001")
    expect(explainOrders(input, result)[cervi].waitingFor).toBe("money")
  })

  it("says an order waits for the factory", () => {
    const input = sampleShop(60 * M)
    const [reason] = explainOrders(input, handMade(input, "2027-02-22", "Lumi-002", 80))
    expect(reason.waitingFor).toBe("factory")
  })

  it("gives no reason to wait when the date before would have done", () => {
    const input = sampleShop(60 * M)
    const [reason] = explainOrders(input, handMade(input, "2027-01-04", "Lumi-002", 80))
    expect(reason.waitingFor).toBeNull()
  })

  it("compares the last order date with not ordering at all", () => {
    const input = sampleShop(60 * M)
    const last = orderDates(input).at(-1)!
    const [reason] = explainOrders(input, handMade(input, last, "Calmi", 375))
    expect(reason.lossIfLater).toBeGreaterThan(0)
  })

  it("has no run-out date for a product with plenty of stock", () => {
    const input = sampleShop(30 * M)
    input.products[0].stock = 10_000
    const [reason] = explainOrders(input, handMade(input, "2026-12-22", "Cervi-001", 80))
    expect(reason).toMatchObject({ runsOutOn: null, lossIfLater: 0 })
  })
})

describe("planMonths", () => {
  const input = sampleShop(30 * M)
  const result = planRestock(input)
  const months = planMonths(input, result)
  const END = "2027-04-21" // day 120

  it("covers today through day 120", () => {
    expect(months.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04"])
    expect(months.flatMap((m) => m.orders)).toEqual(result.orders)
    for (const m of months) for (const o of m.orders) expect(o.date.startsWith(m.month)).toBe(true)
  })

  it("carries each month's closing balance into the next", () => {
    expect(months[0].opening).toBe(input.balance)
    months.forEach((m, i) => {
      expect(m.opening + m.budgetIn - m.toPay).toBe(m.closing)
      if (i > 0) expect(m.opening).toBe(months[i - 1].closing)
    })
    expect(months.at(-1)!.closing).toBe(result.balances.find((b) => b.date === END)!.balance)
  })

  it("counts transfers as budget, and bills and order costs as money to pay", () => {
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
    const transfers = input.transfers.filter((t) => t.date <= END)
    const costs = result.orders.map((o) => o.supplierAmount + (o.packagingOn <= END ? o.packagingAmount : 0) + (o.freightOn <= END ? o.freightAmount : 0))
    expect(sum(months.map((m) => m.budgetIn))).toBe(sum(transfers.map((t) => t.amount)))
    expect(sum(months.map((m) => m.toPay))).toBe(sum(input.payments.map((p) => p.amount)) + sum(costs))
  })
})

describe("shortfall", () => {
  it("reports the lowest point before any new order", () => {
    expect(shortfall(sampleShop(8 * M))).toEqual({ amount: 3_000_000, date: "2026-12-29" })
  })

  it("is null when the bills are covered", () => {
    expect(shortfall(sampleShop(30 * M))).toBeNull()
  })

  it("counts the money that must stay in the account", () => {
    expect(shortfall({ ...sampleShop(12 * M), minBalance: 2 * M })).toEqual({ amount: 1_000_000, date: "2026-12-29" })
  })

  it("leaves a typed order out", () => {
    const fixed = { date: "2026-12-22", sku: "Cervi-001", quantity: 90 }
    expect(shortfall({ ...sampleShop(30 * M), fixed })).toBeNull()
  })
})

describe("nearestQuantities", () => {
  const cervi = sampleShop(30 * M).products[0] // cartons of 10, at least 80

  it.each([
    [85, [80, 90]],
    [40, [80]],
    [170, []],
    [80, []],
    [0, [80]],
    [-10, [80]],
    [85.5, [80]],
    [Number.NaN, [80]],
  ])("for %d suggests %j", (typed, expected) => {
    expect(nearestQuantities(cervi, typed)).toEqual(expected)
  })
})
