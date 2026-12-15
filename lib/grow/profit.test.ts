import { describe, expect, it } from "vitest"

import type { ProductRowKey } from "./products"
import { buildProfit, type ProfitOrder } from "./profit"

const bundleSkus = new Set(["DeepSleep-Kit"])

function order(sku: string, sales: number, fees: number, cost: number | null, extra: Partial<ProfitOrder> = {}): ProfitOrder {
  return {
    channelFees: fees,
    externalStatus: "COMPLETED",
    source: "shopee_api",
    lines: [{ sku, quantity: 1, packSize: "single", sellingPrice: sales, unitCost: cost }],
    ...extra,
  }
}

const listingRow = new Map<number, ProductRowKey | null>([
  [55952823103, "lumi"],
  [40426532493, "calmi"],
  [25697801158, "cervi"],
  [999, null],
])
const campaignItems = new Map([
  [459689924, [55952823103]],
  [461300372, [40426532493]],
  [471459253, [25697801158]],
  [480925183, [25697801158]],
  [1, [999]],
])
const base = {
  orders: [] as ProfitOrder[],
  bundleSkus,
  listingRow,
  campaignItems,
  campaignDays: [] as { campaignId: number; spend: number }[],
  shopAdTotal: 0,
  shopAdDayCount: 28,
  periodDays: 28,
}

describe("buildProfit", () => {
  it("matches the checked figures for 17 November to 14 December 2026", () => {
    const report = buildProfit({
      ...base,
      orders: [
        order("Cervi-001", 32_622_000, 7_146_372, 10_051_080),
        order("Lumi-001", 24_864_530, 5_816_029, 7_358_176),
        order("Calmi-002", 10_199_939, 2_383_204, 1_277_200),
        order("DeepSleep-Kit", 4_940_800, 1_096_283, 1_337_721),
      ],
      campaignDays: [
        { campaignId: 459689924, spend: 4_864_281 },
        { campaignId: 461300372, spend: 2_662_111 },
        { campaignId: 471459253, spend: 896_980 },
        { campaignId: 480925183, spend: 1_638_330 },
      ],
      shopAdTotal: 10_061_702,
    })
    const row = (key: string) => report.rows.find((r) => r.key === key)
    expect(row("cervi")?.profit).toBe(12_889_238)
    expect(row("lumi")?.profit).toBe(6_826_044)
    expect(row("calmi")?.profit).toBe(3_877_424)
    expect(row("kits")).toMatchObject({ ads: 0, adShare: 0, profit: 2_506_796 })
    expect(report.total).toMatchObject({ sales: 72_627_269, ads: 10_061_702, profit: 26_099_502 })
    expect(row("unassigned")).toBeUndefined()
    expect(report.estimate).toBe(false)
    expect(report.adsMissingDays).toBe(0)
  })

  it("shows a loss when ads brought no sales", () => {
    const report = buildProfit({ ...base, campaignDays: [{ campaignId: 459689924, spend: 5_000 }], shopAdTotal: 5_000 })
    expect(report.rows).toHaveLength(1)
    expect(report.rows[0]).toMatchObject({ key: "lumi", sales: 0, ads: 5_000, profit: -5_000, adShare: null })
  })

  it("keeps total ads equal to Shopee's shop total", () => {
    const report = buildProfit({
      ...base,
      campaignDays: [
        { campaignId: 459689924, spend: 5_000 },
        { campaignId: 1, spend: 300 },
        { campaignId: 777, spend: 200 },
      ],
      shopAdTotal: 6_500,
    })
    expect(report.rows.find((r) => r.key === "unassigned")).toMatchObject({ ads: 1_500, profit: -1_500 })
    expect(report.total.ads).toBe(6_500)
  })

  it.each([4_999, 5_300, 4_000])("shows no unassigned row for rounding or a lower shop total (%i)", (shopAdTotal) => {
    const report = buildProfit({ ...base, campaignDays: [{ campaignId: 459689924, spend: 5_000 }], shopAdTotal })
    expect(report.rows.map((r) => r.key)).toEqual(["lumi"])
    expect(report.total.ads).toBe(5_000)
  })

  it("counts physical units in packs", () => {
    const pack = order("Calmi-002", 240_000, 0, 10_000)
    pack.lines[0].packSize = "bundle_3"
    expect(buildProfit({ ...base, orders: [pack] }).rows[0]).toMatchObject({ units: 3, cost: 30_000 })
  })

  it("splits a mixed order's fees by sales", () => {
    const mixed = order("Lumi-001", 100_000, 20_000, 40_000)
    mixed.lines.push({ sku: "Calmi-002", quantity: 2, packSize: "single", sellingPrice: 50_000, unitCost: 20_000 })
    const report = buildProfit({ ...base, orders: [mixed] })
    expect(report.rows.map((r) => [r.key, r.fees])).toEqual([
      ["lumi", 10_000],
      ["calmi", 10_000],
    ])
  })

  it("is an estimate until Shopee completes every synced order", () => {
    const shipped = order("Lumi-001", 1, 0, 0, { externalStatus: "SHIPPED" })
    const manual = order("Lumi-001", 1, 0, 0, { externalStatus: null, source: "manual" })
    expect(buildProfit({ ...base, orders: [shipped] }).estimate).toBe(true)
    expect(buildProfit({ ...base, orders: [manual] }).estimate).toBe(false)
  })

  it("flags a missing product cost", () => {
    const report = buildProfit({ ...base, orders: [order("Cozy-001", 100, 10, null)] })
    expect(report.rows[0]).toMatchObject({ key: "other", costComplete: false })
    expect(report.total.costComplete).toBe(false)
  })

  it("says how many days of ad data are missing", () => {
    expect(buildProfit({ ...base, shopAdDayCount: 25 }).adsMissingDays).toBe(3)
  })

  it("is empty, with no NaN, when nothing happened", () => {
    const report = buildProfit(base)
    expect(report.rows).toEqual([])
    expect(report.total).toMatchObject({ units: 0, sales: 0, fees: 0, cost: 0, ads: 0, profit: 0, adShare: null })
  })
})
