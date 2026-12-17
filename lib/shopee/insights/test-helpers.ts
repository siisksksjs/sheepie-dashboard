import type { ExtrasSale, OfferWindow } from "./store"
import type { AdDay, Campaign, CampaignDay, Discount, InsightsClient, Listing, ModelPrice, Review } from "./client"
import type { InsightsStore } from "./store"

export function adDay(date: string, spend = 100): AdDay {
  return { date, spend, impressions: 10, clicks: 5, directOrders: 1, directGmv: 900, broadOrders: 1, broadGmv: 1_000 }
}

export function campaign(campaignId: number, status = "ongoing"): Campaign {
  return {
    campaignId, itemIds: [campaignId * 10], name: `Campaign ${campaignId}`, status,
    adType: "manual", biddingMethod: "auto", dailyBudget: 150_000,
  }
}

export function review(commentId: number, stars = 5): Review {
  return { commentId, itemId: 7, modelId: null, stars, body: null, createdAt: new Date("2026-12-14T00:00:00Z") }
}

function dates(from: string, to: string): string[] {
  const result: string[] = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) result.push(new Date(t).toISOString().slice(0, 10))
  return result
}

/** A fake Shopee that answers every call and records what was asked. */
export function fakeClient(overrides: Partial<InsightsClient> = {}) {
  const calls: { method: string; args: unknown[] }[] = []
  const base: InsightsClient = {
    getBalance: async () => 6_000_000,
    getAutoTopUp: async () => false,
    listCampaigns: async () => [campaign(1), campaign(2, "paused")],
    getShopAdDays: async (from, to) => dates(from, to).map((date) => adDay(date)),
    getCampaignAdDays: async (ids, from, to) =>
      ids.flatMap((campaignId) => dates(from, to).map((date): CampaignDay => ({ campaignId, ...adDay(date, 50) }))),
    listListings: async (): Promise<Listing[]> => [
      { itemId: 10, name: "Eye mask", status: "NORMAL", views: 7, likes: 1, sold: 1, rating: 5, reviewCount: 1 },
    ],
    getReviewPage: async () => ({ reviews: [review(1)], nextCursor: null }),
    getBuyerIds: async (sns) => new Map(sns.map((sn, i) => [sn, 9_000_001 + i])),
    getKeywords: async () => [{ keyword: "eye mask", searchVolume: 100, suggestedBid: 200, qualityScore: 10 }],
    listModelPrices: async (): Promise<ModelPrice[]> => [
      { itemId: 10, modelId: 1, originalPrice: 289_000, currentPrice: 218_000, stock: 46 },
    ],
    listDiscounts: async () => [],
    getOrderLines: async () => new Map(),
    getVoucherUse: async () => 0,
    ...overrides,
  }
  const client = Object.fromEntries(
    Object.entries(base).map(([method, run]) => [
      method,
      (...args: unknown[]) => {
        calls.push({ method, args })
        return (run as (...a: unknown[]) => unknown)(...args)
      },
    ])
  ) as InsightsClient
  return { client, calls }
}

export type FakeRun = { id: number; job: string; part: string; runDate: string; status: string; message?: string; cursor?: unknown }

/** Keeps rows by their natural key, like the real upserts. */
export function fakeStore(options: {
  orders?: { id: string; orderSn: string }[]
  offers?: OfferWindow[]
  vouchers?: { id: string; voucherId: number }[]
  shopeeOrders?: { id: string; orderSn: string; createdAt: Date }[]
} = {}) {
  const data = {
    campaigns: new Map<number, Campaign>(),
    campaignDays: new Map<string, CampaignDay>(),
    shopDays: new Map<string, AdDay>(),
    balances: [] as { balance: number; autoTopUp: boolean | null }[],
    listings: new Map<string, Listing>(),
    reviews: new Map<number, Review>(),
    keywords: new Map<string, unknown>(),
    buyers: new Map<string, string | null>(),
    modelPrices: null as { readAt: Date; rows: ModelPrice[] } | null,
    extrasSales: [] as ExtrasSale[],
    ordersAskedSince: null as Date | null,
    vouchersAskedSince: null as Date | null,
    voucherUse: [] as [string, number][],
    discounts: null as { readAt: Date; rows: Discount[] } | null,
    runs: [] as FakeRun[],
  }
  const store: InsightsStore = {
    saveCampaigns: async (rows) => rows.forEach((row) => data.campaigns.set(row.campaignId, row)),
    saveCampaignDays: async (rows) => rows.forEach((row) => data.campaignDays.set(`${row.campaignId}:${row.date}`, row)),
    saveShopAdDays: async (rows) => rows.forEach((row) => data.shopDays.set(row.date, row)),
    saveBalance: async (_at, balance, autoTopUp) => void data.balances.push({ balance, autoTopUp }),
    saveListings: async (date, rows) => rows.forEach((row) => data.listings.set(`${row.itemId}:${date}`, row)),
    saveReviews: async (rows) => {
      const added = rows.filter((row) => !data.reviews.has(row.commentId)).length
      rows.forEach((row) => data.reviews.set(row.commentId, row))
      return { added }
    },
    saveKeywords: async (week, itemId, rows) => rows.forEach((row) => data.keywords.set(`${itemId}:${row.keyword}:${week}`, row)),
    ordersWithoutBuyer: async (limit) => (options.orders ?? []).filter((o) => !data.buyers.has(o.id)).slice(0, limit),
    saveBuyers: async (rows) => rows.forEach((row) => data.buyers.set(row.orderId, row.buyerKey)),
    saveModelPrices: async (readAt, rows) => void (data.modelPrices = { readAt, rows }),
    offerWindows: async () => options.offers ?? [],
    shopeeOrdersSince: async (since) => {
      data.ordersAskedSince = since
      return (options.shopeeOrders ?? []).filter((order) => order.createdAt >= since)
    },
    saveExtrasSales: async (rows) => void data.extrasSales.push(...rows),
    vouchersSince: async (since) => {
      data.vouchersAskedSince = since
      return options.vouchers ?? []
    },
    saveVoucherUse: async (id, used) => void data.voucherUse.push([id, used]),
    saveDiscounts: async (readAt, rows) => void (data.discounts = { readAt, rows }),
    liveListingIds: async () => [10, 20],
    startRun: async (job, part, runDate) => data.runs.push({ id: data.runs.length + 1, job, part, runDate, status: "running" }),
    finishRun: async (id, result) => void Object.assign(data.runs[id - 1], result),
    partIsDone: async (part, runDate) => data.runs.some((r) => r.part === part && r.runDate === runDate && r.status === "ok"),
    lastCursor: async (part) => data.runs.filter((r) => r.part === part && r.cursor !== undefined).at(-1)?.cursor ?? null,
  }
  return { store, data }
}
