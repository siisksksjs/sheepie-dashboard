import { addDays, jakartaDate } from "@/lib/grow/dates"
import { ShopeeApiError } from "../client"
import { buyerKey } from "./buyer-key"
import type { InsightsClient } from "./client"
import type { InsightsStore } from "./store"

const RECENT_DAYS = 7
const WINDOW_DAYS = 28
const HISTORY_MONTHS = 6
const BUYER_ORDERS_PER_RUN = 500
/** This many orders without a single buyer means Shopee stopped sending them. */
const SUSPICIOUS_BLANKS = 20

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

const ads: Part = async ({ client, store, now, timeLeft, progress }) => {
  const readAt = now()
  const today = jakartaDate(readAt)
  const campaigns = await client.listCampaigns()
  await store.saveCampaigns(campaigns, readAt)
  await store.saveBalance(readAt, await client.getBalance(), await client.getAutoTopUp())

  const ids = campaigns.map((campaign) => campaign.campaignId)
  const readDays = async (from: string, to: string) => {
    const shopDays = await client.getShopAdDays(from, to)
    const campaignDays = await client.getCampaignAdDays(ids, from, to)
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
  await store.saveListings(jakartaDate(now()), await client.listListings())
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
  if (ids.size === 0 && orders.length >= SUSPICIOUS_BLANKS) {
    throw new Error(`Shopee sent no buyer for any of ${orders.length} orders`)
  }
  await store.saveBuyers(
    orders.map((order) => {
      const id = ids.get(order.orderSn)
      return { orderId: order.id, buyerKey: id === undefined ? null : buyerKey(id, buyerSecret) }
    })
  )
}

export const dailyParts: { name: "ads" | "listings" | "reviews" | "buyers"; run: Part }[] = [
  { name: "ads", run: ads },
  { name: "listings", run: listings },
  { name: "reviews", run: reviews },
  { name: "buyers", run: buyers },
]

/** Today's spend, with fresh budgets, for the pace alerts. */
export const hourlyAds: Part = async ({ client, store, now }) => {
  const readAt = now()
  const today = jakartaDate(readAt)
  await store.saveBalance(readAt, await client.getBalance(), null)
  const campaigns = await client.listCampaigns()
  await store.saveCampaigns(campaigns, readAt)
  const running = campaigns.filter((campaign) => campaign.status === "ongoing").map((campaign) => campaign.campaignId)
  if (running.length === 0) return
  await store.saveCampaignDays(await client.getCampaignAdDays(running, addDays(today, -1), today))
}

function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((weekday + 6) % 7))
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
