import { readFileSync, writeFileSync } from "node:fs"
import { expect, it } from "vitest"

import { createShopeeClient } from "../client"
import { createInsightsClient } from "./client"
import { dailyParts } from "./parts"
import { fakeStore } from "./test-helpers"

/**
 * Reads the real shop with the real client and saves to memory only. Run it with
 * LIVE_SHOPEE_ENV_FILE=/path/to/.env.shopee.local; it is skipped otherwise.
 */
const envFile = process.env.LIVE_SHOPEE_ENV_FILE
const WANTED = ["SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_SYNC_SECRET"]

async function liveClient() {
  const env = Object.fromEntries(
    readFileSync(envFile!, "utf8")
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
      .filter(([name]) => WANTED.includes(name))
  )
  const response = await fetch("https://dashboard.sheepiesleep.com/api/shopee/token", {
    headers: { "x-shopee-sync-secret": env.SHOPEE_SYNC_SECRET },
  })
  expect(response.status).toBe(200)
  const token = (await response.json()) as { shop_id: number; access_token: string }
  const shopee = createShopeeClient({ partnerId: Number(env.SHOPEE_PARTNER_ID), partnerKey: env.SHOPEE_PARTNER_KEY })
  return createInsightsClient(shopee, { shopId: token.shop_id, accessToken: token.access_token })
}

it.skipIf(!envFile)(
  "campaign days add up to the shop total on the real shop",
  async () => {
    const client = await liveClient()
    const { store, data } = fakeStore()
    const cursors: unknown[] = []
    for (const part of dailyParts.filter(({ name }) => name === "ads" || name === "listings")) {
      await part.run({
        client, store, now: () => new Date(), timeLeft: () => true, buyerSecret: undefined,
        progress: (cursor) => void cursors.push(cursor),
      })
    }

    const byDay = new Map<string, number>()
    for (const day of data.campaignDays.values()) byDay.set(day.date, (byDay.get(day.date) ?? 0) + day.spend)
    const gaps = [...data.shopDays.values()].map((day) => ({ date: day.date, gap: day.spend - (byDay.get(day.date) ?? 0) }))
    const byMonth: Record<string, { shop: number; campaigns: number; unlistedDays: number }> = {}
    for (const day of data.shopDays.values()) {
      const month = (byMonth[day.date.slice(0, 7)] ??= { shop: 0, campaigns: 0, unlistedDays: 0 })
      month.shop += day.spend
      month.campaigns += byDay.get(day.date) ?? 0
      if (day.spend - (byDay.get(day.date) ?? 0) >= 1_000) month.unlistedDays++
    }
    const november = [...data.shopDays.values()]
      .filter((day) => day.date.startsWith("2026-11"))
      .reduce((sum, day) => sum + day.spend, 0)
    const dates = [...data.shopDays.keys()].sort()
    console.log({
      days: dates.length, from: dates[0], to: dates.at(-1), campaigns: data.campaigns.size,
      listings: data.listings.size, novemberSpend: november, lastCursor: cursors.at(-1),
    })
    console.table(byMonth)
    console.log("last gap:", gaps.filter(({ gap }) => gap >= 1_000).map(({ date }) => date).sort().at(-1))
    expect(november).toBe(10_158_208)
    // Some older spend is under no listed campaign, so the shop total may be higher, never lower.
    expect(gaps.filter(({ gap }) => gap <= -1_000)).toEqual([])
  },
  180_000
)

it.skipIf(!envFile)(
  "reviews come newest first, and every live listing gets a keyword answer",
  async () => {
    const client = await liveClient()
    const times: number[] = []
    for (let cursor: string | null = ""; cursor !== null; ) {
      const page = await client.getReviewPage(cursor)
      times.push(...page.reviews.map((review) => review.createdAt.getTime()))
      cursor = page.nextCursor
    }
    const live = (await client.listListings()).filter((listing) => listing.status === "NORMAL")
    const counts: number[] = []
    for (const listing of live) counts.push((await client.getKeywords(listing.itemId)).length)
    console.log({ reviews: times.length, listings: live.length, keywordsPerListing: counts.join(" ") })
    expect(times).toEqual([...times].sort((a, b) => b - a))
  },
  180_000
)

it.skipIf(!envFile)(
  "every live option has a price, and discounts name the options they cover",
  async () => {
    const client = await liveClient()
    const { store, data } = fakeStore()
    const startedAt = Date.now()
    await dailyParts.find(({ name }) => name === "offers")!.run({
      client, store, now: () => new Date(), timeLeft: () => true, buyerSecret: undefined, progress: () => {},
    })
    const { readAt, rows: prices } = data.modelPrices!
    const discounts = data.discounts!.rows
    console.table(prices)
    console.table(discounts.map(({ name, endAt, prices: covered }) => ({ name, endAt: endAt.toISOString(), options: covered.length })))
    console.log("seconds:", Math.round((Date.now() - startedAt) / 1000))
    const live = (await client.listListings()).filter((listing) => listing.status === "NORMAL").map((listing) => listing.itemId)
    expect(new Set(prices.map((price) => price.itemId))).toEqual(new Set(live))
    expect(discounts.flatMap((discount) => discount.prices).filter((price) => !(price.price > 0))).toEqual([])
    // Far enough back to meet discounts whose listings or options are gone.
    const all = await client.listDiscounts(new Date(0))
    console.log("discounts ever:", all.length, "without known prices:", all.filter((discount) => discount.prices.length === 0).length)
    expect(all.length).toBeGreaterThanOrEqual(discounts.length)
    if (process.env.LIVE_OFFERS_FILE) writeFileSync(process.env.LIVE_OFFERS_FILE, JSON.stringify({ readAt, prices, discounts }))
  },
  180_000
)
