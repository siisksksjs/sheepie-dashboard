import { describe, expect, it, vi } from "vitest"

import { ShopeeApiError } from "../client"
import { buyerKey } from "./buyer-key"
import type { InsightsClient } from "./client"
import { dailyParts, hourlyAds, weeklyKeywords, type Part } from "./parts"
import { adDay, campaign, fakeClient, fakeStore, review } from "./test-helpers"

const NOW = new Date("2026-12-14T22:30:00Z") // 15 December, 05:30 in Jakarta
const SECRET = "0123456789abcdef0123456789abcdef"
const part = (name: string) => dailyParts.find((p) => p.name === name)!.run

async function run(
  target: Part,
  {
    client = fakeClient(),
    store = fakeStore(),
    timeLeft = () => true,
    buyerSecret = SECRET,
  }: {
    client?: ReturnType<typeof fakeClient>
    store?: ReturnType<typeof fakeStore>
    timeLeft?: () => boolean
    buyerSecret?: string
  } = {}
) {
  const progress = vi.fn()
  const outcome = await target({ client: client.client, store: store.store, now: () => NOW, timeLeft, buyerSecret, progress })
    .then(() => null)
    .catch((error: Error) => error)
  return { error: outcome, progress, data: store.data, calls: client.calls, store, client }
}

describe("ads", () => {
  it("saves settings, balance and the last 7 complete days, then fills back 6 months", async () => {
    const { error, data, progress } = await run(part("ads"))
    expect(error).toBeNull()
    expect([...data.campaigns.keys()]).toEqual([1, 2])
    expect(data.balances).toEqual([{ balance: 6_000_000, autoTopUp: false }])
    const dates = [...data.shopDays.keys()].sort()
    expect(dates[0]).toBe("2026-06-16")
    expect(dates.at(-1)).toBe("2026-12-14")
    expect(dates).toHaveLength(182)
    expect(data.campaignDays.size).toBe(182 * 2)
    expect(progress).toHaveBeenLastCalledWith({ done: true })
  })

  it("never asks for more than 28 days or for a single day", async () => {
    const { calls } = await run(part("ads"))
    for (const { args } of calls.filter((c) => c.method === "getShopAdDays")) {
      const length = (Date.parse(args[1] as string) - Date.parse(args[0] as string)) / 86_400_000 + 1
      expect(length).toBeGreaterThan(1)
      expect(length).toBeLessThanOrEqual(28)
    }
  })

  it("gives the same rows when it runs twice", async () => {
    const store = fakeStore()
    await run(part("ads"), { store })
    const first = JSON.stringify([...store.data.campaignDays])
    await run(part("ads"), { store })
    expect(JSON.stringify([...store.data.campaignDays])).toBe(first)
  })

  it("continues from the saved position when time ran out", async () => {
    const store = fakeStore()
    let checks = 0
    const first = await run(part("ads"), { store, timeLeft: () => ++checks <= 2 })
    const cursor = first.progress.mock.lastCall?.[0] as { nextEnd: string }
    expect(cursor.nextEnd).toBe("2026-10-12")
    store.data.runs.push({ id: 1, job: "daily", part: "ads", runDate: "2026-12-15", status: "ok", cursor })

    const second = await run(part("ads"), { store })
    const ranges = second.calls.filter((c) => c.method === "getShopAdDays").map((c) => c.args)
    expect(ranges[0]).toEqual(["2026-12-08", "2026-12-14"])
    expect(ranges[1]).toEqual(["2026-09-15", "2026-10-12"])
    expect(store.data.shopDays.size).toBe(182)
  })

  it("does not fill back again once it is done", async () => {
    const store = fakeStore()
    store.data.runs.push({ id: 1, job: "daily", part: "ads", runDate: "2026-12-14", status: "ok", cursor: { done: true } })
    const { calls } = await run(part("ads"), { store })
    expect(calls.filter((c) => c.method === "getShopAdDays")).toHaveLength(1)
  })

  it("stops when Shopee says the date is too old", async () => {
    const getShopAdDays: InsightsClient["getShopAdDays"] = async (from) => {
      if (from < "2026-11-01") throw new ShopeeApiError("ads.performance.error_date_too_old", "too old")
      return [adDay(from)]
    }
    const { error, progress } = await run(part("ads"), { client: fakeClient({ getShopAdDays }) })
    expect(error).toBeNull()
    expect(progress).toHaveBeenLastCalledWith({ done: true })
  })

  it("keeps what it saved, and its position, when Shopee fails halfway", async () => {
    const getShopAdDays: InsightsClient["getShopAdDays"] = async (from) => {
      if (from < "2026-11-01") throw new ShopeeApiError("http_500", "Shopee is down")
      return [adDay(from)]
    }
    const { error, data, progress } = await run(part("ads"), { client: fakeClient({ getShopAdDays }) })
    expect(error?.message).toBe("Shopee is down")
    expect([...data.shopDays.keys()]).toEqual(["2026-12-08", "2026-11-10"])
    expect(progress).toHaveBeenLastCalledWith({ nextEnd: "2026-11-09" })
  })
})

describe("ads that come back empty", () => {
  it.each<[string, Partial<InsightsClient>]>([
    ["no campaigns", { listCampaigns: async () => [] }],
    ["no days", { getShopAdDays: async () => [] }],
    ["spend without any campaign", { getCampaignAdDays: async () => [] }],
  ])("%s: fails and does not call the first read finished", async (_label, overrides) => {
    const { error, progress } = await run(part("ads"), { client: fakeClient(overrides) })
    expect(error?.message).toMatch(/Shopee sent no/)
    expect(progress).not.toHaveBeenCalledWith({ done: true })
  })
})

describe("listings", () => {
  it("fails when Shopee sends none", async () => {
    const { error } = await run(part("listings"), { client: fakeClient({ listListings: async () => [] }) })
    expect(error?.message).toMatch(/Shopee sent no listings/)
  })

  it("saves one reading per listing for today in Jakarta", async () => {
    const { data } = await run(part("listings"))
    expect([...data.listings.keys()]).toEqual(["10:2026-12-15"])
  })
})

describe("reviews", () => {
  const pages: Record<string, { reviews: ReturnType<typeof review>[]; nextCursor: string | null }> = {
    "": { reviews: [review(6), review(5)], nextCursor: "a" },
    a: { reviews: [review(4), review(3)], nextCursor: "b" },
    b: { reviews: [review(2), review(1)], nextCursor: null },
  }
  const client = () => fakeClient({ getReviewPage: async (cursor) => pages[cursor] })

  it("reads every page the first time", async () => {
    const { data, progress } = await run(part("reviews"), { client: client() })
    expect(data.reviews.size).toBe(6)
    expect(progress).toHaveBeenLastCalledWith({ done: true })
  })

  it("later stops at the first page with nothing new", async () => {
    const store = fakeStore()
    await run(part("reviews"), { client: client(), store })
    store.data.runs.push({ id: 1, job: "daily", part: "reviews", runDate: "2026-12-14", status: "ok", cursor: { done: true } })
    const second = await run(part("reviews"), { client: client(), store })
    expect(second.calls).toHaveLength(1)
  })

  it("does not stop early when the first full read was never finished", async () => {
    const store = fakeStore()
    await store.store.saveReviews([review(6), review(5)])
    await run(part("reviews"), { client: client(), store })
    expect(store.data.reviews.size).toBe(6)
  })
})

describe("buyers", () => {
  const orders = [
    { id: "o1", orderSn: "SN1" },
    { id: "o2", orderSn: "SN2" },
  ]

  it("stores only the scrambled code", async () => {
    const { data } = await run(part("buyers"), { store: fakeStore({ orders }) })
    expect(data.buyers.get("o1")).toBe(buyerKey(9_000_001, SECRET))
    expect(JSON.stringify([...data.buyers])).not.toContain("9000001")
  })

  it("remembers orders without a buyer, so they are not asked again", async () => {
    const client = fakeClient({ getBuyerIds: async () => new Map([["SN1", null], ["SN2", 5]]) })
    const { data } = await run(part("buyers"), { client, store: fakeStore({ orders }) })
    expect(data.buyers.get("o1")).toBeNull()
    expect(data.buyers.get("o2")).toBe(buyerKey(5, SECRET))
  })

  it("fails without a secret, before asking Shopee", async () => {
    const { error, calls } = await run(part("buyers"), { store: fakeStore({ orders }), buyerSecret: "" })
    expect(error?.message).toBe("SHOPEE_BUYER_HASH_SECRET is not set")
    expect(calls).toHaveLength(0)
  })

  it("asks again later for an order Shopee left out", async () => {
    const client = fakeClient({ getBuyerIds: async () => new Map([["SN2", 5]]) })
    const { data } = await run(part("buyers"), { client, store: fakeStore({ orders }) })
    expect([...data.buyers.keys()]).toEqual(["o2"])
  })

  it("fails instead of saving blanks when a day's orders all come without a buyer", async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: `o${i}`, orderSn: `SN${i}` }))
    const client = fakeClient({ getBuyerIds: async (sns) => new Map(sns.map((sn) => [sn, null])) })
    const { error, data } = await run(part("buyers"), { client, store: fakeStore({ orders: many }) })
    expect(error?.message).toMatch(/no buyer/i)
    expect(data.buyers.size).toBe(0)
  })
})

describe("hourlyAds", () => {
  it("reads the balance and today's spend for running campaigns only", async () => {
    const { calls, data } = await run(hourlyAds)
    expect(calls.find((c) => c.method === "getCampaignAdDays")?.args).toEqual([[1], "2026-12-14", "2026-12-15"])
    expect(data.balances).toEqual([{ balance: 6_000_000, autoTopUp: null }])
    expect([...data.campaignDays.keys()]).toEqual(["1:2026-12-14", "1:2026-12-15"])
  })

  it("asks for no spend when nothing is running", async () => {
    const client = fakeClient({ listCampaigns: async () => [campaign(1, "paused")] })
    expect((await run(hourlyAds, { client })).calls.some((c) => c.method === "getCampaignAdDays")).toBe(false)
  })
})

describe("weeklyKeywords", () => {
  it("files keywords under that week's Monday", async () => {
    const { data } = await run(weeklyKeywords)
    expect([...data.keywords.keys()]).toEqual(["10:eye mask:2026-12-14", "20:eye mask:2026-12-14"])
  })

  it("carries on after one listing fails, then reports it", async () => {
    const client = fakeClient({
      getKeywords: async (itemId) => {
        if (itemId === 10) throw new Error("no keywords for this one")
        return [{ keyword: "bantal", searchVolume: 1, suggestedBid: 1, qualityScore: 1 }]
      },
    })
    const { data, error } = await run(weeklyKeywords, { client })
    expect([...data.keywords.keys()]).toEqual(["20:bantal:2026-12-14"])
    expect(error?.message).toBe("1 of 2 listings failed: no keywords for this one")
  })
})

describe("offers", () => {
  it("saves prices with running discounts and those that ended in the last 14 days", async () => {
    const { error, data, calls } = await run(part("offers"))
    expect(error).toBeNull()
    expect(data.modelPrices).toMatchObject({ readAt: NOW, rows: [{ itemId: 10, modelId: 1 }] })
    expect(data.discounts).toEqual({ readAt: NOW, rows: [] })
    expect(calls.find((c) => c.method === "listDiscounts")?.args).toEqual([new Date("2026-11-30T22:30:00Z")])
  })

  it("fails without saving when Shopee sends no prices", async () => {
    const { error, data } = await run(part("offers"), { client: fakeClient({ listModelPrices: async () => [] }) })
    expect(error?.message).toBe("Shopee sent no prices")
    expect(data.modelPrices).toBeNull()
  })

  it("keeps the prices when the discounts cannot be read, and still fails", async () => {
    const client = fakeClient({ listDiscounts: async () => Promise.reject(new Error("discounts are down")) })
    const { error, data } = await run(part("offers"), { client })
    expect(error?.message).toBe("discounts are down")
    expect(data.modelPrices?.rows).toHaveLength(1)
    expect(data.discounts).toBeNull()
  })
})

describe("extras", () => {
  const offer = { id: "o1", dealId: 77, from: new Date("2026-12-10T00:00:00Z"), until: new Date("2026-12-14T00:00:00Z"), mainItemIds: [10] }
  const order = (id: string, createdAt: string) => ({ id, orderSn: `SN-${id}`, createdAt: new Date(createdAt) })
  const line = (itemId: number, dealId: number | null, isExtra: boolean, quantity = 1) =>
    ({ itemId, modelId: itemId * 10, dealId, isExtra, quantity, price: isExtra ? 179_000 : 838_000 })

  it("asks Shopee nothing while there are no offers", async () => {
    const { error, calls } = await run(part("extras"))
    expect(error).toBeNull()
    expect(calls).toEqual([])
  })

  it("saves main products sold while the offer ran, and every extra of the deal", async () => {
    const store = fakeStore({
      offers: [offer],
      shopeeOrders: [order("a", "2026-12-11T00:00:00Z"), order("b", "2026-12-12T00:00:00Z"), order("c", "2026-12-14T00:00:01Z"), order("d", "2026-12-12T00:00:00Z")],
    })
    const client = fakeClient({
      getOrderLines: async () =>
        new Map([
          // The same extra on two lines is one row.
          ["SN-a", [line(10, 77, false), line(20, 77, true), line(20, 77, true, 2)]],
          ["SN-b", [line(10, null, false), line(20, null, false)]],
          // Too late for the offer.
          ["SN-c", [line(10, null, false)]],
          // Another deal's extra.
          ["SN-d", [line(30, 5, true)]],
        ]),
    })
    const { error, data, calls } = await run(part("extras"), { client, store })
    expect(error).toBeNull()
    expect(calls.map((c) => c.args)).toEqual([[["SN-a", "SN-b", "SN-c", "SN-d"]]])
    expect(data.extrasSales).toEqual([
      { orderId: "a", offerId: "o1", itemId: 10, modelId: 100, isExtra: false, quantity: 1, price: 838_000 },
      { orderId: "a", offerId: "o1", itemId: 20, modelId: 200, isExtra: true, quantity: 3, price: 179_000 },
      { orderId: "b", offerId: "o1", itemId: 10, modelId: 100, isExtra: false, quantity: 1, price: 838_000 },
    ])
  })

  it("looks back 30 days at most", async () => {
    const store = fakeStore({ offers: [{ ...offer, from: new Date("2026-06-01T00:00:00Z"), until: new Date("2026-12-31T00:00:00Z") }] })
    await run(part("extras"), { store })
    expect(store.data.ordersAskedSince).toEqual(new Date("2026-11-14T22:30:00Z"))
    const old = fakeStore({ offers: [{ ...offer, from: new Date("2026-06-01T00:00:00Z"), until: new Date("2026-10-01T00:00:00Z") }] })
    await run(part("extras"), { store: old })
    expect(old.data.ordersAskedSince).toBeNull()
  })
})

describe("vouchers", () => {
  it("saves how often each voucher was used, and goes on after one that fails", async () => {
    const store = fakeStore({ vouchers: [{ id: "v1", voucherId: 5 }, { id: "v2", voucherId: 6 }, { id: "v3", voucherId: 7 }] })
    const client = fakeClient({
      getVoucherUse: async (voucherId: number) => {
        if (voucherId === 6) throw new Error("not found")
        return voucherId
      },
    })
    const { error, data } = await run(part("vouchers"), { client, store })
    expect(data.voucherUse).toEqual([["v1", 5], ["v3", 7]])
    expect(error?.message).toBe("1 of 3 vouchers failed: not found")
    expect(data.vouchersAsked).toEqual([new Date("2026-12-07T22:30:00Z"), NOW])
  })
})
