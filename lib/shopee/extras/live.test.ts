import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

import { createShopeeClient } from "../client"
import { createExtrasClient } from "./client"

/**
 * Reads the real shop's add-on deals and refuses to write. Run it with
 * LIVE_SHOPEE_ENV_FILE=/path/to/.env.shopee.local; it is skipped otherwise.
 */
const envFile = process.env.LIVE_SHOPEE_ENV_FILE

it.skipIf(!envFile)(
  "understands the deals of the real shop",
  async () => {
    const env = Object.fromEntries(
      readFileSync(envFile!, "utf8")
        .split("\n")
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
    )
    const response = await fetch("https://dashboard.sheepiesleep.com/api/shopee/token", {
      headers: { "x-shopee-sync-secret": env.SHOPEE_SYNC_SECRET },
    })
    expect(response.status).toBe(200)
    const token = (await response.json()) as { shop_id: number; access_token: string }
    const auth = { shopId: token.shop_id, accessToken: token.access_token }
    const shopee = createShopeeClient({ partnerId: Number(env.SHOPEE_PARTNER_ID), partnerKey: env.SHOPEE_PARTNER_KEY })
    const request: typeof shopee.request = (method, ...rest) => {
      if (method !== "GET") throw new Error("This test only reads")
      return shopee.request(method, ...rest)
    }
    const client = createExtrasClient({ request }, auth)

    console.log("open deals:", (await client.listOpenDeals()).length)
    const past = await request("GET", "/api/v2/add_on_deal/get_add_on_deal_list", auth, {
      params: { promotion_status: "all", page_no: 1, page_size: 100 },
    })
    const ids = ((past.response as { add_on_deal_list: { add_on_deal_id: number }[] | null }).add_on_deal_list ?? []).map((deal) => deal.add_on_deal_id)
    for (const id of ids.slice(0, 10)) {
      const deal = await client.readDeal(id)
      expect(deal.name).not.toBe("")
      expect(["extra", "gift"]).toContain(deal.kind)
      if (deal.kind === "gift") expect(deal.minSpend).toBeGreaterThan(0)
      for (const extra of deal.extras) expect([extra.itemId, extra.modelId, extra.price, extra.limit].every(Number.isFinite)).toBe(true)
    }
    console.log("deals read:", ids.length)
  },
  60_000
)
