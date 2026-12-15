import { readFileSync } from "node:fs"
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

it.skipIf(!envFile)(
  "campaign days add up to the shop total on the real shop",
  async () => {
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
    const client = createInsightsClient(shopee, { shopId: token.shop_id, accessToken: token.access_token })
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
