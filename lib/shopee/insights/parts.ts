import { addDays, jakartaDate, mondayOf } from "@/lib/grow/dates"
import { ShopeeApiError } from "../client"
import { buyerKey } from "./buyer-key"
import type { Campaign, InsightsClient } from "./client"
import type { ExtrasSale, InsightsStore } from "./store"

const RECENT_DAYS = 7
const WINDOW_DAYS = 28
const HISTORY_MONTHS = 6
/** How long ago a discount may have ended and still be worth a warning. */
const ENDED_DISCOUNT_DAYS = 14
/** Long enough to see an order that was paid or changed late. */
const EXTRAS_DAYS = 30
/** An order can still be cancelled some days after a voucher ended. */
const VOUCHER_DAYS = 7
const BUYER_ORDERS_PER_RUN = 500
/** This many orders without a single buyer means Shopee stopped sending them. */
const SUSPICIOUS_BLANKS = 3

export type PartDeps = {
  client: InsightsClient
  store: InsightsStore
  now: () => Date
  /** False once the job should stop starting new work. */
  timeLeft: () => boolean
  buyerSecret: string | undefined
  /** Remembers how far a long first read got, even when the part fails later. */
  progress: (cursor: unknown) => void
}
export type Part = (deps: PartDeps) => Promise<void>

type Cursor = { done?: boolean; nextEnd?: string } | null

function earliestHistory(today: string): string {
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() - HISTORY_MONTHS)
  return addDays(date.toISOString().slice(0, 10), 1)
}

/** The shop always has campaigns, so an empty list is a bad answer. */
async function readCampaigns(client: InsightsClient): Promise<Campaign[]> {
  const campaigns = await client.listCampaigns()
  if (campaigns.length === 0) throw new Error("Shopee sent no campaigns")
  return campaigns
}

const ads: Part = async ({ client, store, now, timeLeft, progress }) => {
  const readAt = now()
  const today = jakartaDate(readAt)
  const campaigns = await readCampaigns(client)
  await store.saveCampaigns(campaigns, readAt)
  await store.saveBalance(readAt, await client.getBalance(), await client.getAutoTopUp())

  const ids = campaigns.map((campaign) => campaign.campaignId)
  const readDays = async (from: string, to: string) => {
    const shopDays = await client.getShopAdDays(from, to)
    if (shopDays.length === 0) throw new Error(`Shopee sent no ad days from ${from} to ${to}`)
    const campaignDays = await client.getCampaignAdDays(ids, from, to)
    if (campaignDays.length === 0 && shopDays.some((day) => day.spend > 0)) {
      throw new Error(`Shopee sent no campaign days from ${from} to ${to}`)
    }
    await store.saveShopAdDays(shopDays)
    await store.saveCampaignDays(campaignDays)
  }

  // Shopee still corrects recent days, so the last week is read again every time.
  await readDays(addDays(today, -RECENT_DAYS), addDays(today, -1))

  const cursor = (await store.lastCursor("ads")) as Cursor
  if (cursor?.done) return
  const earliest = earliestHistory(today)
  let nextEnd = cursor?.nextEnd ?? addDays(today, -RECENT_DAYS - 1)
  while (nextEnd >= earliest) {
    if (!timeLeft()) return
    const windowStart = addDays(nextEnd, 1 - WINDOW_DAYS)
    const from = windowStart < earliest ? earliest : windowStart
    try {
      // Shopee refuses a single day, so a lone last day is read with the next one.
      await readDays(from, from === nextEnd ? addDays(nextEnd, 1) : nextEnd)
    } catch (error) {
      if (error instanceof ShopeeApiError && error.code === "ads.performance.error_date_too_old") break
      throw error
    }
    nextEnd = addDays(from, -1)
    progress({ nextEnd })
  }
  progress({ done: true })
}

const listings: Part = async ({ client, store, now }) => {
  const readings = await client.listListings()
  if (readings.length === 0) throw new Error("Shopee sent no listings")
  await store.saveListings(jakartaDate(now()), readings)
}

const reviews: Part = async ({ client, store, timeLeft, progress }) => {
  const firstReadDone = Boolean(((await store.lastCursor("reviews")) as Cursor)?.done)
  let cursor: string | null = ""
  while (cursor !== null) {
    if (!timeLeft()) return
    const page = await client.getReviewPage(cursor)
    const { added } = await store.saveReviews(page.reviews)
    if (firstReadDone && added === 0) return
    cursor = page.nextCursor
  }
  progress({ done: true })
}

const buyers: Part = async ({ client, store, buyerSecret }) => {
  if (!buyerSecret) throw new Error("SHOPEE_BUYER_HASH_SECRET is not set")
  const orders = await store.ordersWithoutBuyer(BUYER_ORDERS_PER_RUN)
  if (orders.length === 0) return
  const ids = await client.getBuyerIds(orders.map((order) => order.orderSn))
  const answered = orders.filter((order) => ids.has(order.orderSn))
  if (answered.length >= SUSPICIOUS_BLANKS && answered.every((order) => ids.get(order.orderSn) === null)) {
    throw new Error(`Shopee sent no buyer for any of ${answered.length} orders`)
  }
  // Orders Shopee left out are asked for again next time.
  await store.saveBuyers(
    answered.map((order) => {
      const id = ids.get(order.orderSn) ?? null
      return { orderId: order.id, buyerKey: id === null ? null : buyerKey(id, buyerSecret) }
    })
  )
}

const offers: Part = async ({ client, store, now }) => {
  const readAt = now()
  const prices = await client.listModelPrices()
  if (prices.length === 0) throw new Error("Shopee sent no prices")
  // Saved first, so that a problem with the discounts does not cost the price checks.
  await store.saveModelPrices(readAt, prices)
  const since = new Date(readAt.getTime() - ENDED_DISCOUNT_DAYS * 86_400_000)
  await store.saveDiscounts(readAt, await client.listDiscounts(since))
}

/** Who bought a main product while an offer of extras ran, and who took the extra. */
const extras: Part = async ({ client, store, now }) => {
  const earliest = now().getTime() - EXTRAS_DAYS * 86_400_000
  const offers = (await store.offerWindows()).filter((offer) => offer.until.getTime() >= earliest)
  if (offers.length === 0) return
  const since = new Date(Math.max(earliest, Math.min(...offers.map((offer) => offer.from.getTime()))))
  const orders = await store.shopeeOrdersSince(since)
  if (orders.length === 0) return
  const lines = await client.getOrderLines(orders.map((order) => order.orderSn))

  const sales = new Map<string, ExtrasSale>()
  for (const order of orders) {
    for (const line of lines.get(order.orderSn) ?? []) {
      for (const offer of offers) {
        const inDeal = line.dealId === offer.dealId
        const isMain = offer.mainItemIds.includes(line.itemId) && order.createdAt >= offer.from && order.createdAt <= offer.until
        if (!inDeal && !isMain) continue
        const isExtra = inDeal && line.isExtra
        const key = [order.id, offer.id, line.itemId, line.modelId, isExtra].join()
        const known = sales.get(key)
        if (known) known.quantity += line.quantity
        else {
          const { itemId, modelId, quantity, price } = line
          sales.set(key, { orderId: order.id, offerId: offer.id, itemId, modelId, isExtra, quantity, price })
        }
      }
    }
  }
  if (sales.size > 0) await store.saveExtrasSales([...sales.values()])
}

/** How often each voucher was used. */
const vouchers: Part = async ({ client, store, now }) => {
  const open = await store.vouchersBetween(new Date(now().getTime() - VOUCHER_DAYS * 86_400_000), now())
  const errors: string[] = []
  for (const { id, voucherId } of open) {
    try {
      await store.saveVoucherUse(id, await client.getVoucherUse(voucherId))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Unknown error")
    }
  }
  if (errors.length > 0) throw new Error(`${errors.length} of ${open.length} vouchers failed: ${errors[0]}`)
}

export const dailyParts: { name: "ads" | "listings" | "reviews" | "buyers" | "offers" | "extras" | "vouchers"; run: Part }[] = [
  { name: "ads", run: ads },
  { name: "listings", run: listings },
  { name: "reviews", run: reviews },
  { name: "buyers", run: buyers },
  { name: "offers", run: offers },
  { name: "extras", run: extras },
  { name: "vouchers", run: vouchers },
]

/** Today's spend, with fresh budgets, for the pace alerts. */
export const hourlyAds: Part = async ({ client, store, now }) => {
  const readAt = now()
  const today = jakartaDate(readAt)
  await store.saveBalance(readAt, await client.getBalance(), null)
  const campaigns = await readCampaigns(client)
  await store.saveCampaigns(campaigns, readAt)
  const running = campaigns.filter((campaign) => campaign.status === "ongoing").map((campaign) => campaign.campaignId)
  if (running.length === 0) return
  await store.saveCampaignDays(await client.getCampaignAdDays(running, addDays(today, -1), today))
}

export const weeklyKeywords: Part = async ({ client, store, now }) => {
  const week = mondayOf(jakartaDate(now()))
  const items = await store.liveListingIds()
  const errors: string[] = []
  for (const item of items) {
    try {
      await store.saveKeywords(week, item, await client.getKeywords(item))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Unknown error")
    }
  }
  if (errors.length > 0) throw new Error(`${errors.length} of ${items.length} listings failed: ${errors[0]}`)
}
