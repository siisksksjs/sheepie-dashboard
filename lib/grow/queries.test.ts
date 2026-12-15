import { beforeEach, describe, expect, it, vi } from "vitest"

import { addDays, resolvePeriod } from "./dates"
import { fakeSupabase } from "./test-helpers"

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }))
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }))

const { getAdsTab, getFreshness, getProfitTab } = await import("./queries")

const TODAY = "2026-12-15"
const NOW = new Date("2026-12-15T05:00:00Z")
const PERIOD = resolvePeriod("28d", TODAY)

type Tables = Parameters<typeof fakeSupabase>[0]

function tables(overrides: Tables = {}): Tables {
  return {
    orders: [],
    products: [
      { sku: "Lumi-001", is_bundle: false, cost_per_unit: 40_000 },
      { sku: "DeepSleep-Kit", is_bundle: true, cost_per_unit: 90_000 },
    ],
    shopee_listing_map: [
      { item_id: 10, model_id: 1, sku: "Lumi-001" },
      { item_id: 10, model_id: 2, sku: "DeepSleep-Kit" },
      { item_id: 10, model_id: 3, sku: null },
    ],
    shopee_ad_campaigns: [],
    shopee_ad_daily: [],
    shopee_ad_shop_daily: [],
    shopee_ad_balance: [],
    shopee_insight_runs: [],
    grow_events: [],
    ...overrides,
  }
}

function use(overrides: Tables = {}, options?: Parameters<typeof fakeSupabase>[1]) {
  mocks.createClient.mockResolvedValue(fakeSupabase(tables(overrides), options))
}

function order(id: number, date: string, extra: Record<string, unknown> = {}) {
  return {
    id: String(id).padStart(6, "0"),
    channel: "shopee",
    status: "shipped",
    source: "shopee_api",
    external_status: "COMPLETED",
    order_date: date,
    channel_fees: 10_000,
    order_line_items: [{ sku: "Lumi-001", quantity: 1, pack_size: "single", selling_price: 100_000, cost_per_unit_snapshot: 30_000 }],
    ...extra,
  }
}

const adRow = (date: string, spend = 1_000) => ({
  date, spend, impressions: 10, clicks: 5, direct_orders: 1, direct_gmv: 3_000, broad_orders: 1, broad_gmv: 4_000,
})
const adRows = (count: number, end = "2026-12-14") => Array.from({ length: count }, (_, i) => adRow(addDays(end, -i)))
const campaign = (id: number, extra: Record<string, unknown> = {}) => ({
  campaign_id: id, item_ids: [10], name: `Campaign ${id}`, status: "ongoing", daily_budget: 150_000, ...extra,
})

beforeEach(() => mocks.createClient.mockReset())

describe("getProfitTab", () => {
  it("counts every order, past the 1,000-row limit", async () => {
    use({ orders: Array.from({ length: 1_500 }, (_, i) => order(i, addDays("2026-12-14", -(i % 28)))) })
    const { report } = await getProfitTab(PERIOD, TODAY)
    expect(report.total).toMatchObject({ units: 1_500, sales: 150_000_000, fees: 15_000_000, cost: 45_000_000 })
  })

  it("counts only paid or shipped Shopee orders inside the period", async () => {
    use({
      orders: [
        order(1, PERIOD.start),
        order(2, PERIOD.end),
        order(3, addDays(PERIOD.start, -1)),
        order(4, TODAY),
        order(5, PERIOD.end, { channel: "tokopedia" }),
        order(6, PERIOD.end, { status: "returned" }),
      ],
    })
    expect((await getProfitTab(PERIOD, TODAY)).report.total.units).toBe(2)
  })

  it("uses today's product cost when an order has none saved", async () => {
    const lines = [{ sku: "Lumi-001", quantity: 1, pack_size: "single", selling_price: 100_000, cost_per_unit_snapshot: null }]
    use({ orders: [order(1, PERIOD.end, { order_line_items: lines })] })
    expect((await getProfitTab(PERIOD, TODAY)).report.total).toMatchObject({ cost: 40_000, costComplete: true })
  })

  it("gives an eye mask listing that also sells kits to the eye mask", async () => {
    use({
      orders: [order(1, PERIOD.end)],
      shopee_ad_campaigns: [campaign(1)],
      shopee_ad_daily: [{ campaign_id: 1, ...adRow(PERIOD.end, 20_000) }],
      shopee_ad_shop_daily: [adRow(PERIOD.end, 20_000)],
    })
    const { report } = await getProfitTab(PERIOD, TODAY)
    expect(report.rows).toHaveLength(1)
    expect(report.rows[0]).toMatchObject({ key: "lumi", ads: 20_000, profit: 40_000 })
  })

  it("says how many days of ad data are missing", async () => {
    use({ shopee_ad_shop_daily: adRows(25) })
    expect((await getProfitTab(PERIOD, TODAY)).report.adsMissingDays).toBe(3)
  })

  it("reads automatic top-up from the latest reading that has it", async () => {
    use({
      shopee_ad_balance: [
        { read_at: "2026-12-13T22:30:00Z", balance: 1, auto_top_up: false },
        { read_at: "2026-12-14T22:30:00Z", balance: 1, auto_top_up: true },
        { read_at: "2026-12-15T04:20:00Z", balance: 1, auto_top_up: null },
      ],
    })
    expect((await getProfitTab(PERIOD, TODAY)).autoTopUp).toBe(true)
  })

  it("shows the six latest started events, newest first, whatever the period", async () => {
    const event = (name: string, start_date: string, end_date = start_date) => ({ name, start_date, end_date, kind: "double_date" })
    use({
      orders: Array.from({ length: 200 }, (_, i) => order(i, addDays("2026-12-14", -i))),
      shopee_ad_shop_daily: adRows(180),
      grow_events: [
        ...["07-07", "08-08", "09-09", "10-10", "11-11", "12-12"].map((d) => event(d, `2026-${d}`)),
        event("Payday Nov", "2026-11-25", "2026-11-30"),
        event("1.1", "2027-01-01"),
      ],
    })
    const { recaps } = await getProfitTab(resolvePeriod("7d", TODAY), TODAY)
    expect(recaps.map((r) => r.event.name)).toEqual(["12-12", "Payday Nov", "11-11", "10-10", "09-09", "08-08"])
    expect(recaps[0]).toMatchObject({
      actual: { orders: 1, sales: 100_000, ads: 1_000, profit: 59_000 },
      normal: { orders: 1, sales: 100_000, ads: 1_000, profit: 59_000 },
    })
  })

  it("leaves days without ad data out of the recap instead of calling ads free", async () => {
    use({
      orders: Array.from({ length: 60 }, (_, i) => order(i, addDays("2026-12-14", -i))),
      grow_events: [{ name: "12.12", start_date: "2026-12-12", end_date: "2026-12-12", kind: "double_date" }],
    })
    expect((await getProfitTab(PERIOD, TODAY)).recaps).toEqual([])
  })

  it("fails loudly instead of showing zero sales", async () => {
    use({}, { failing: { orders: "connection lost" } })
    await expect(getProfitTab(PERIOD, TODAY)).rejects.toThrow("connection lost")
  })
})

describe("getFreshness", () => {
  const run = (id: number, part: string, status: string, at: string, message: string | null = null) => ({
    id, part, status, message, started_at: at, finished_at: status === "running" ? null : at,
  })

  it("keeps both the last good read and a failure after it", async () => {
    use({
      shopee_insight_runs: [
        run(1, "ads", "ok", "2026-12-13T22:31:00Z"),
        run(2, "ads", "failed", "2026-12-14T22:31:00Z", "Shopee is down"),
        run(3, "reviews", "failed", "2026-12-13T22:31:00Z", "old problem"),
        run(4, "reviews", "ok", "2026-12-14T22:31:00Z"),
      ],
    })
    expect(await getFreshness(["ads", "reviews", "listings"], NOW)).toEqual({
      ads: { lastOk: "2026-12-13T22:31:00Z", lastFailed: { at: "2026-12-14T22:31:00Z", message: "Shopee is down" } },
      reviews: { lastOk: "2026-12-14T22:31:00Z", lastFailed: null },
      listings: { lastOk: null, lastFailed: null },
    })
  })

  it("counts a skipped read, and one that was cut off, as not read", async () => {
    use({
      shopee_insight_runs: [
        run(1, "ads", "skipped", "2026-12-14T22:31:00Z", "Shopee access token has expired"),
        run(2, "reviews", "running", "2026-12-14T22:31:00Z"),
        run(3, "listings", "running", "2026-12-15T04:58:00Z"),
      ],
    })
    const result = await getFreshness(["ads", "reviews", "listings"], NOW)
    expect(result.ads.lastFailed?.message).toBe("Shopee access token has expired")
    expect(result.reviews.lastFailed?.message).toBe("The read was cut off before it finished")
    expect(result.listings.lastFailed).toBeNull()
  })
})

describe("getAdsTab", () => {
  it("has no balance and no days left before the first read", async () => {
    use()
    expect(await getAdsTab(NOW)).toMatchObject({ balance: null, daysLeft: null, campaigns: [], trend: [] })
  })

  it("works out days left from the last 7 complete days", async () => {
    use({
      shopee_ad_balance: [
        { read_at: "2026-12-15T04:20:00Z", balance: 5_000, auto_top_up: null },
        { read_at: "2026-12-14T04:20:00Z", balance: 99_000, auto_top_up: null },
      ],
      shopee_ad_shop_daily: [...adRows(28), adRow(TODAY, 900_000)],
    })
    const tab = await getAdsTab(NOW)
    expect(tab).toMatchObject({ balance: 5_000, averagePerDay: 1_000, daysLeft: 5 })
    expect(tab.trend).toHaveLength(28)
    expect(tab.trend[0].date).toBe("2026-11-17")
    expect(tab.trend.at(-1)).toEqual({
      date: "2026-12-14", spend: 1_000, impressions: 10, clicks: 5, directOrders: 1, directGmv: 3_000, broadOrders: 1, broadGmv: 4_000,
    })
  })

  it("keeps today's spend apart from the last 28 days, running campaigns first", async () => {
    use({
      shopee_ad_campaigns: [campaign(1, { status: "paused" }), campaign(2, { item_ids: [999] }), campaign(3, { status: "ended" })],
      shopee_ad_daily: [
        { campaign_id: 1, ...adRow("2026-12-10", 7_000) },
        { campaign_id: 2, ...adRow("2026-12-14", 2_000) },
        { campaign_id: 2, ...adRow(TODAY, 500) },
        { campaign_id: 2, ...adRow("2026-11-16", 80_000) },
      ],
    })
    expect((await getAdsTab(NOW)).campaigns).toEqual([
      { id: 2, name: "Campaign 2", rowLabel: "Several products", status: "ongoing", budget: 150_000, spendToday: 500, spend28: 2_000, sales28: 4_000 },
      { id: 1, name: "Campaign 1", rowLabel: "LumiCloud eye mask", status: "paused", budget: 150_000, spendToday: 0, spend28: 7_000, sales28: 4_000 },
    ])
  })
})
