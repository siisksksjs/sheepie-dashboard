import { describe, expect, it } from "vitest"

import { dailyIncome, netPricePerUnit, type PaidOrder } from "./plan-profit"

type Line = PaidOrder["lines"][number]
const line = (sku: string, sellingPrice: number, quantity = 1, packSize: string | null = null): Line => ({ sku, sellingPrice, quantity, packSize })
const order = (lines: Line[], channelFees: number | null = null, date = "2026-12-10"): PaidOrder => ({ date, channelFees, lines })

describe("dailyIncome", () => {
  it("spreads the payout after fees over every day of the window", () => {
    const orders = [
      order([line("A", 300_000)], 60_000, "2026-11-22"),
      order([line("A", 300_000)], 60_000, "2026-12-21"),
      order([line("A", 9_000_000)], 0, "2026-11-21"),
      order([line("A", 9_000_000)], 0, "2026-12-22"),
    ]
    expect(dailyIncome(orders, "2026-11-22", "2026-12-21")).toBe(16_000)
  })
})

describe("netPricePerUnit", () => {
  const kits = [{ bundle: "Kit", sku: "A", quantity: 1 }, { bundle: "Kit", sku: "B", quantity: 1 }]
  const costs = new Map([["A", 240_000], ["B", 60_000]])

  it("splits a kit's net sales over its parts by product cost", () => {
    const prices = netPricePerUnit([order([line("Kit", 1_200_000)], 200_000)], kits, costs)
    expect([...prices]).toEqual([["A", 800_000], ["B", 200_000]])
  })

  it("weighs a part by how many of it the kit holds, and counts them all as units", () => {
    const doubled = [{ bundle: "Kit", sku: "A", quantity: 1 }, { bundle: "Kit", sku: "B", quantity: 4 }]
    const prices = netPricePerUnit([order([line("Kit", 960_000)])], doubled, costs)
    expect([prices.get("A"), prices.get("B")]).toEqual([480_000, 120_000])
  })

  it("counts a bundle_2 line as two units", () => {
    expect(netPricePerUnit([order([line("A", 200_000, 1, "bundle_2")])], [], costs).get("A")).toBe(100_000)
  })

  it("averages over every unit sold, alone or in a kit, after each line's share of the fees", () => {
    const orders = [order([line("A", 300_000), line("B", 100_000)], 40_000), order([line("A", 130_000, 2)])]
    const prices = netPricePerUnit(orders, [], costs)
    expect([prices.get("A"), prices.get("B")]).toEqual([(270_000 + 260_000) / 3, 90_000])
  })

  it("leaves out a kit with a part of unknown cost, so no part gets another's money", () => {
    const orders = [order([line("Kit", 1_000_000)]), order([line("A", 500_000)])]
    expect([...netPricePerUnit(orders, kits, new Map([["A", 240_000]]))]).toEqual([["A", 500_000]])
  })
})
