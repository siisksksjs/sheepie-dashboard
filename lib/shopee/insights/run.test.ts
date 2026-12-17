import { describe, expect, it, vi } from "vitest"

import type { ShopeeConnection } from "../store"
import { runInsightJob, type InsightJob } from "./run"
import { adDay, fakeClient, fakeStore } from "./test-helpers"

const NOW = new Date("2026-12-14T22:30:00Z")
const SECRET = "0123456789abcdef0123456789abcdef"

function connection(overrides: Partial<ShopeeConnection> = {}) {
  return {
    channel: "shopee", shopId: 555, accessToken: "access_live_secret", refreshToken: "refresh_live_secret",
    accessExpiresAt: new Date(NOW.getTime() + 3_600_000), ...overrides,
  } as ShopeeConnection
}

function setup(client = fakeClient(), conn: ShopeeConnection | null = connection()) {
  const store = fakeStore({ orders: [{ id: "o1", orderSn: "SN1" }] })
  const makeClient = vi.fn(() => client.client)
  const start = (job: InsightJob) =>
    runInsightJob(job, { connection: async () => conn, makeClient, store: store.store, now: () => NOW, buyerSecret: SECRET })
  return { start, makeClient, data: store.data, calls: client.calls }
}

describe("runInsightJob", () => {
  it("runs every daily part and records it", async () => {
    const { start, data } = setup()
    const result = await start("daily")
    expect(result.parts).toEqual(["ads", "listings", "reviews", "buyers", "offers", "extras", "vouchers"].map((part) => ({ part, status: "ok" })))
    expect(data.runs.map((r) => [r.job, r.part, r.runDate, r.status])).toEqual(
      ["ads", "listings", "reviews", "buyers", "offers", "extras", "vouchers"].map((part) => ["daily", part, "2026-12-15", "ok"])
    )
  })

  it("keeps going when one part fails", async () => {
    const { start } = setup(fakeClient({ getReviewPage: async () => Promise.reject(new Error("reviews are down")) }))
    expect((await start("daily")).parts).toEqual([
      { part: "ads", status: "ok" },
      { part: "listings", status: "ok" },
      { part: "reviews", status: "failed", message: "reviews are down" },
      { part: "buyers", status: "ok" },
      { part: "offers", status: "ok" },
      { part: "extras", status: "ok" },
      { part: "vouchers", status: "ok" },
    ])
  })

  it("only retries unfinished daily parts", async () => {
    let down = true
    const client = fakeClient({
      getReviewPage: async () => {
        if (down) throw new Error("reviews are down")
        return { reviews: [], nextCursor: null }
      },
    })
    const { start, calls } = setup(client)
    await start("daily")
    down = false
    calls.length = 0
    expect((await start("daily")).parts.map((p) => p.status)).toEqual(["already_done", "already_done", "ok", "already_done", "already_done", "already_done", "already_done"])
    expect(calls.map((c) => c.method)).toEqual(["getReviewPage"])
  })

  it.each([
    ["the token has expired", connection({ accessExpiresAt: new Date(NOW.getTime() + 59_000) }), "Shopee access token has expired"],
    ["Shopee is not connected", null, "Shopee is not connected"],
  ])("skips everything, without calling Shopee, when %s", async (_label, conn, message) => {
    const { start, makeClient, data } = setup(fakeClient(), conn)
    const result = await start("daily")
    expect(result.parts.every((p) => p.status === "skipped" && p.message === message)).toBe(true)
    expect(makeClient).not.toHaveBeenCalled()
    expect(data.runs.every((r) => r.status === "skipped")).toBe(true)
  })

  it("records the position of a part that failed halfway", async () => {
    const { start, data } = setup(
      fakeClient({
        getShopAdDays: async (from) => {
          if (from < "2026-11-01") throw new Error("down")
          return [adDay(from)]
        },
      })
    )
    await start("daily")
    expect(data.runs[0]).toMatchObject({ part: "ads", status: "failed", cursor: { nextEnd: "2026-11-09" } })
  })

  it("never stores a token or a request address from an error", async () => {
    const leak = "Failed https://partner.shopeemobile.com/api/v2/x?access_token=access_live_secret&sign=abc with access_live_secret"
    const { start, data } = setup(fakeClient({ listListings: async () => Promise.reject(new Error(leak + "x".repeat(500))) }))
    const result = await start("daily")
    const stored = JSON.stringify([result, data.runs])
    expect(stored).not.toContain("access_live_secret")
    expect(stored).not.toContain("sign=abc")
    expect(data.runs[1].message!.length).toBeLessThanOrEqual(300)
  })

  it("runs the hourly and weekly jobs as one part each, every time", async () => {
    const { start } = setup()
    expect((await start("ads_hourly")).parts).toEqual([{ part: "ads_hourly", status: "ok" }])
    expect((await start("ads_hourly")).parts).toEqual([{ part: "ads_hourly", status: "ok" }])
    expect((await start("weekly")).parts).toEqual([{ part: "keywords", status: "ok" }])
  })
})
