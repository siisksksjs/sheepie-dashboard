import { beforeEach, describe, expect, it, vi } from "vitest"

import { addDays, resolvePeriod } from "./dates"
import { fakeSupabase } from "./test-helpers"

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }))
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }))

const { getAdsTab, getCustomersTab, getFreshness, getListingsTab, getOffersTab, getProfitTab } = await import("./queries")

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
    shopee_listing_daily: [],
    shopee_keywords: [],
    shopee_reviews: [],
    shopee_boost_settings: [],
    shopee_boost_runs: [],
    ...overrides,
  }
}

function serve(overrides: Tables = {}, options?: Parameters<typeof fakeSupabase>[1]) {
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
    serve({ orders: Array.from({ length: 1_500 }, (_, i) => order(i, addDays("2026-12-14", -(i % 28)))) })
    const { report } = await getProfitTab(PERIOD, TODAY)
    expect(report.total).toMatchObject({ units: 1_500, sales: 150_000_000, fees: 15_000_000, cost: 45_000_000 })
  })

  it("counts only paid or shipped Shopee orders inside the period", async () => {
    serve({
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
    serve({ orders: [order(1, PERIOD.end, { order_line_items: lines })] })
    expect((await getProfitTab(PERIOD, TODAY)).report.total).toMatchObject({ cost: 40_000, costComplete: true })
  })

  it("gives an eye mask listing that also sells kits to the eye mask", async () => {
    serve({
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
    serve({ shopee_ad_shop_daily: adRows(25) })
    expect((await getProfitTab(PERIOD, TODAY)).report.adsMissingDays).toBe(3)
  })

  it("reads automatic top-up from the latest reading that has it", async () => {
    serve({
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
    serve({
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
    serve({
      orders: Array.from({ length: 60 }, (_, i) => order(i, addDays("2026-12-14", -i))),
      grow_events: [{ name: "12.12", start_date: "2026-12-12", end_date: "2026-12-12", kind: "double_date" }],
    })
    expect((await getProfitTab(PERIOD, TODAY)).recaps).toEqual([])
  })

  it("fails loudly instead of showing zero sales", async () => {
    serve({}, { failing: { orders: "connection lost" } })
    await expect(getProfitTab(PERIOD, TODAY)).rejects.toThrow("connection lost")
  })
})

describe("getFreshness", () => {
  const run = (id: number, part: string, status: string, at: string, message: string | null = null) => ({
    id, part, status, message, started_at: at, finished_at: status === "running" ? null : at,
  })

  it("keeps both the last good read and a failure after it", async () => {
    serve({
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
    serve({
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
    serve()
    expect(await getAdsTab(NOW)).toMatchObject({ balance: null, daysLeft: null, campaigns: [], trend: [], totalRoas: null })
  })

  it("works out days left from the last 7 complete days", async () => {
    serve({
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
    serve({
      shopee_ad_campaigns: [campaign(1, { status: "paused" }), campaign(2, { item_ids: [999] }), campaign(3, { status: "ended" })],
      shopee_ad_daily: [
        { campaign_id: 1, ...adRow("2026-12-10", 7_000) },
        { campaign_id: 2, ...adRow("2026-12-14", 2_000) },
        { campaign_id: 2, ...adRow(TODAY, 500) },
        { campaign_id: 2, ...adRow("2026-11-16", 80_000) },
      ],
    })
    expect((await getAdsTab(NOW)).campaigns).toEqual([
      { id: 2, name: "Campaign 2", rowLabel: "No single product", status: "ongoing", budget: 150_000, spendToday: 500, spend28: 2_000, sales28: 4_000, roas: { roas: 2, breakEven: null, verdict: null } },
      { id: 1, name: "Campaign 1", rowLabel: "LumiCloud eye mask", status: "paused", budget: 150_000, spendToday: null, spend28: 7_000, sales28: 4_000, roas: { roas: 4_000 / 7_000, breakEven: null, verdict: null } },
    ])
  })

  it("compares each campaign's ROAS with what its product keeps from a sale over the same 28 days", async () => {
    serve({
      orders: [
        order(1, "2026-12-14"),
        order(2, "2026-11-17"),
        // Outside the 28 days: today, and the day before they start.
        order(3, TODAY, { channel_fees: 90_000 }),
        order(4, "2026-11-16", { channel_fees: 90_000 }),
      ],
      shopee_ad_campaigns: [campaign(1)],
      shopee_ad_daily: [
        { campaign_id: 1, ...adRow("2026-12-14", 1_000), clicks: 100 },
        { campaign_id: 1, ...adRow(TODAY, 9_000), clicks: 900 },
      ],
      shopee_ad_shop_daily: [adRow("2026-12-14", 2_000), adRow(TODAY, 9_000)],
    })
    const tab = await getAdsTab(NOW)
    expect(tab.campaigns[0].roas).toEqual({ roas: 4, breakEven: 100_000 / 60_000, verdict: "above" })
    expect(tab.totalRoas).toBe(2)
  })
})

describe("getListingsTab", () => {
  const reading = (item_id: number, date: string, extra: Record<string, unknown> = {}) => ({
    item_id, date, item_name: `Sheepie Eye Mask ${item_id}`, status: "NORMAL", views: 1_000, likes: 1, sold: 1, rating: 4.9, review_count: 30, ...extra,
  })
  const readings = (item_id: number, count: number) => Array.from({ length: count }, (_, i) => reading(item_id, addDays(TODAY, -i)))

  it("keeps collecting views until there are 30 readings, then gives a rate", async () => {
    serve({ shopee_listing_daily: readings(10, 12) })
    expect((await getListingsTab(TODAY)).listings[0].view).toEqual({ status: "collecting", readings: 12 })

    const kit = [{ sku: "DeepSleep-Kit", quantity: 1, pack_size: "single", selling_price: 1, cost_per_unit_snapshot: 1 }]
    serve({
      shopee_listing_daily: readings(10, 30),
      orders: [
        ...Array.from({ length: 20 }, (_, i) => order(i, addDays(TODAY, -1 - i))),
        order(50, addDays(TODAY, -31)),
        order(51, addDays(TODAY, -1), { order_line_items: kit }),
      ],
    })
    expect((await getListingsTab(TODAY)).listings[0].view).toEqual({ status: "ready", rate: 0.02 })
  })

  it("has no view rate when two live listings sell the same product, or a listing has no single product", async () => {
    const map = [10, 11].map((item_id) => ({ item_id, model_id: 1, sku: "Lumi-001" }))
    serve({ shopee_listing_map: map, shopee_listing_daily: [10, 11, 12].flatMap((id) => readings(id, 30)) })
    const { listings } = await getListingsTab(TODAY)
    expect(listings.map((l) => [l.itemId, l.rowLabel, l.view])).toEqual([
      [10, "LumiCloud eye mask", null],
      [11, "LumiCloud eye mask", null],
      [12, "No single product", null],
    ])
  })

  it("shows live listings from the latest reading only, most viewed first", async () => {
    serve({
      shopee_listing_daily: [
        reading(10, TODAY, { views: 5 }),
        reading(11, TODAY, { views: 50 }),
        reading(12, TODAY, { status: "UNLIST", views: 500 }),
        reading(13, addDays(TODAY, -1), { views: 900 }),
      ],
    })
    expect((await getListingsTab(TODAY)).listings.map((l) => l.itemId)).toEqual([11, 10])
  })

  it("flags a listing whose ads stopped bringing orders", async () => {
    serve({
      shopee_listing_daily: [reading(10, TODAY)],
      shopee_ad_campaigns: [campaign(1)],
      shopee_ad_daily: Array.from({ length: 35 }, (_, i) => ({
        campaign_id: 1, ...adRow(addDays(TODAY, -35 + i)), clicks: 50, direct_orders: i < 28 ? 2 : 0,
      })),
    })
    expect((await getListingsTab(TODAY)).listings[0].ad).toEqual({ recent: 0, before: 0.04, recentClicks: 350, dropped: true })
  })

  it("compares the latest week's keywords with the week before and checks the title", async () => {
    const word = (keyword: string, week: string, search_volume: number, item_id = 10) => ({
      item_id, keyword, week, search_volume, suggested_bid: 200, quality_score: 9,
    })
    serve({
      shopee_listing_daily: [reading(10, TODAY), reading(11, TODAY)],
      shopee_keywords: [
        word("eye mask", "2026-12-14", 200), word("masker mata", "2026-12-14", 900),
        word("eye mask", "2026-12-07", 100), word("masker mata", "2026-11-30", 5),
        word("eye mask", "2026-12-14", 200, 11),
      ],
    })
    const { listings } = await getListingsTab(TODAY)
    const keywords = (itemId: number) => listings.find((l) => l.itemId === itemId)?.keywords
    expect(keywords(10)).toEqual([
      { keyword: "masker mata", searchVolume: 900, suggestedBid: 200, qualityScore: 9, isNew: true, change: null, inTitle: false },
      { keyword: "eye mask", searchVolume: 200, suggestedBid: 200, qualityScore: 9, isNew: false, change: 1, inTitle: true },
    ])
    expect(keywords(11)?.[0]).toMatchObject({ isNew: false, change: null })
  })

  it("sorts reviews into low ones and ones with text, newest first", async () => {
    const review = (comment_id: number, stars: number, body: string | null, created_at: string, item_id = 10) => ({
      comment_id, item_id, model_id: null, stars, body, created_at,
    })
    serve({
      shopee_reviews: [
        review(1, 3, null, "2026-12-01T00:00:00Z"),
        review(2, 4, "Bahannya lembut", "2026-12-02T00:00:00Z"),
        review(3, 5, null, "2026-12-13T18:00:00Z", 999),
        review(4, 1, "Bau", "2026-12-03T00:00:00Z"),
      ],
    })
    const tab = await getListingsTab(TODAY)
    expect(tab.lowReviews.map((r) => r.id)).toEqual([4, 1])
    expect(tab.textReviews.map((r) => r.id)).toEqual([4, 2])
    expect(tab.textReviews[1]).toEqual({
      id: 2, product: "LumiCloud eye mask", stars: 4, body: "Bahannya lembut", topics: ["comfort", "material"], day: "2026-12-02",
    })
    // 18:00 UTC on Sunday is already Monday in Jakarta.
    expect(tab.reviewsPerWeek).toHaveLength(12)
    expect(tab.reviewsPerWeek.slice(-3)).toEqual([
      { week: "2026-11-30", count: 3 },
      { week: "2026-12-07", count: 0 },
      { week: "2026-12-14", count: 1 },
    ])
  })
})

describe("getCustomersTab", () => {
  const answer = (value: Record<string, unknown>) =>
    serve({}, { rpc: { get_shopee_repeat_buyers: { since: null, buyers: 0, repeat_buyers: 0, orders: 0, median_days_between: null, second_order: [], ...value } } })

  it("has no rate before there are buyers", async () => {
    answer({})
    expect(await getCustomersTab()).toMatchObject({ since: null, buyers: 0, repeatRate: null, medianDays: null, secondOrder: [] })
  })

  it("gives the share of buyers who came back", async () => {
    answer({ since: "2026-11-04T01:00:00Z", buyers: 4, repeat_buyers: 1, median_days_between: 9.5 })
    expect(await getCustomersTab()).toMatchObject({ buyers: 4, repeatBuyers: 1, repeatRate: 0.25, medianDays: 9.5 })
  })

  it("adds colours together in what they bought next", async () => {
    answer({ buyers: 9, repeat_buyers: 6, second_order: [{ sku: "DeepSleep-Kit", orders: 3 }, { sku: "Lumi-001", orders: 2 }, { sku: "Lumi-002", orders: 2 }] })
    expect((await getCustomersTab()).secondOrder).toEqual([
      { label: "LumiCloud eye mask", orders: 4 },
      { label: "Kits", orders: 3 },
    ])
  })
})

describe("getOffersTab", () => {
  it("shows the offers with when they were last read", async () => {
    mocks.createClient.mockResolvedValue(
      fakeSupabase(
        tables({
          shopee_model_prices: [
            { item_id: 10, model_id: 1, original_price: 218_000, current_price: 218_000, stock: 5, read_at: "2026-12-14T22:31:00Z" },
          ],
          shopee_discounts: [], shopee_flash_sales: [], shopee_flash_settings: [], shopee_flash_runs: [],
          bundle_compositions: [],
          grow_settings: [],
          stock_on_hand: [{ sku: "Lumi-001", current_stock: 0 }],
          shopee_extras_offers: [],
          shopee_extras_log: [],
          shopee_extras_sales: [],
          shopee_vouchers: [],
          shopee_bundles: [],
          shopee_insight_runs: [
            { id: 1, part: "offers", status: "ok", message: null, started_at: "2026-12-14T22:31:00Z", finished_at: "2026-12-14T22:31:20Z" },
          ],
        })
      )
    )
    const { prices, warnings, freshness, extras, extrasFreshness, flashSales } = await getOffersTab(NOW)
    expect(flashSales.settings.enabled).toBe(false)
    expect(flashSales.options).toHaveLength(4)
    expect(extras.catalog.listings).toHaveLength(1)
    expect(extrasFreshness).toEqual({ lastOk: null, lastFailed: null })
    expect(prices).toHaveLength(1)
    expect(warnings.map(({ kind }) => kind)).toEqual(["sold_out"])
    expect(freshness).toEqual({ lastOk: "2026-12-14T22:31:20Z", lastFailed: null })
  })
})

describe("getListingsTab auto boost", () => {
  it("shows auto boost switched off, with the three single listings, before it is used", async () => {
    serve()
    const { autoBoost } = await getListingsTab(TODAY)
    expect(autoBoost.settings).toEqual({ enabled: false, itemIds: [40426532493, 55952823103, 25697801158] })
    expect(autoBoost.listings.map((listing) => listing.name)).toEqual(["CalmiCloud Earplug", "LumiCloud Eye Mask", "CerviCloud Pillow"])
    expect(autoBoost.lastRun).toBeNull()
  })
})
