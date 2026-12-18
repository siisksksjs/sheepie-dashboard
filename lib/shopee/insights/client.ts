import { ShopeeApiError, type ShopeeAuth, type createShopeeClient } from "../client"

/**
 * Every Shopee endpoint the insights jobs may call. They only read, so
 * nothing that changes the shop, and no token endpoint, belongs here.
 */
export const ALLOWED_PATHS: ReadonlySet<string> = new Set(
  [
    "ads/get_total_balance",
    "ads/get_shop_toggle_info",
    "ads/get_product_level_campaign_id_list",
    "ads/get_product_level_campaign_setting_info",
    "ads/get_all_cpc_ads_daily_performance",
    "ads/get_product_campaign_daily_performance",
    "ads/get_recommended_keyword_list",
    "product/get_item_list",
    "product/get_item_base_info",
    "product/get_item_extra_info",
    "product/get_comment",
    "product/get_model_list",
    "discount/get_discount_list",
    "discount/get_discount",
    "order/get_order_detail",
    "voucher/get_voucher",
  ].map((name) => `/api/v2/${name}`)
)

const CAMPAIGN_BATCH = 100
const ITEM_BATCH = 50
const ORDER_BATCH = 50
const PAGE_SIZE = 100
const LISTING_STATUSES = ["NORMAL", "UNLIST"]
const CALL_GAP_MS = 200

export type AdMetrics = {
  spend: number
  impressions: number
  clicks: number
  directOrders: number
  directGmv: number
  broadOrders: number
  broadGmv: number
}
/** `date` is a Jakarta `YYYY-MM-DD`. */
export type AdDay = AdMetrics & { date: string }
export type CampaignDay = AdDay & { campaignId: number }
export type Campaign = {
  campaignId: number
  itemIds: number[]
  name: string
  status: string
  adType: string
  biddingMethod: string
  dailyBudget: number
}
export type Listing = {
  itemId: number
  name: string
  status: string
  views: number
  likes: number
  sold: number
  rating: number
  reviewCount: number
}
export type Review = {
  commentId: number
  itemId: number
  modelId: number | null
  stars: number
  body: string | null
  createdAt: Date
}
/** One option of a listing. `modelId` is 0 for a listing without options. */
export type OrderLine = {
  itemId: number
  modelId: number
  /** The add-on deal the line was bought in, if any. */
  dealId: number | null
  isExtra: boolean
  quantity: number
  price: number
}
export type ModelPrice = {
  itemId: number
  modelId: number
  originalPrice: number
  /** What a buyer pays now, with any discount. */
  currentPrice: number
  stock: number
}
export type Discount = {
  discountId: number
  name: string
  startAt: Date
  endAt: Date
  prices: { itemId: number; modelId: number; price: number }[]
}
export type Keyword = { keyword: string; searchVolume: number; suggestedBid: number; qualityScore: number }

type Raw = Record<string, unknown>
type Params = Record<string, string | number>

export function assertAllowed(path: string): void {
  if (!ALLOWED_PATHS.has(path)) throw new Error(`Shopee endpoint not allowed: ${path}`)
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

/** The list in an answer. A missing list is a failure: read as "no data" it would hide the problem. */
function rows(value: unknown, what: string): Raw[] {
  if (!Array.isArray(value)) throw new ShopeeApiError("http_malformed", `Shopee sent an answer without its ${what}`)
  return value as Raw[]
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

/** Shopee ads dates are DD-MM-YYYY; everything in the dashboard is YYYY-MM-DD. */
function flipDate(date: string): string {
  return date.split("-").reverse().join("-")
}

function dateRange(from: string, to: string): Params {
  // Shopee rejects a range whose start and end are the same day.
  if (from === to) throw new Error("Shopee ads need different start and end dates")
  return { start_date: flipDate(from), end_date: flipDate(to) }
}

function toAdDay(raw: Raw): AdDay {
  return {
    date: flipDate(text(raw.date)),
    spend: Math.round(num(raw.expense)),
    impressions: num(raw.impression),
    clicks: num(raw.clicks),
    directOrders: num(raw.direct_order),
    directGmv: Math.round(num(raw.direct_gmv)),
    broadOrders: num(raw.broad_order),
    broadGmv: Math.round(num(raw.broad_gmv)),
  }
}

/** A missing price or stock is a failure: read as zero it would set off false warnings. */
function toModelPrice(itemId: number, modelId: number, raw: Raw): ModelPrice {
  const price = (Array.isArray(raw.price_info) ? raw.price_info[0] : undefined) as Raw | undefined
  if (!(num(price?.current_price) > 0)) {
    throw new ShopeeApiError("http_malformed", `Shopee sent an option without its price (listing ${itemId})`)
  }
  const stock = ((raw.stock_info_v2 as Raw | undefined)?.summary_info as Raw | undefined)?.total_available_stock
  if (typeof stock !== "number") {
    throw new ShopeeApiError("http_malformed", `Shopee sent an option without its stock (listing ${itemId})`)
  }
  return {
    itemId,
    modelId,
    originalPrice: Math.round(num(price?.original_price)),
    currentPrice: Math.round(num(price?.current_price)),
    stock,
  }
}

/** Typed, read-only Shopee calls for the insights jobs. */
export function createInsightsClient(
  shopee: Pick<ReturnType<typeof createShopeeClient>, "request">,
  auth: ShopeeAuth,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, CALL_GAP_MS))
) {
  let called = false

  /** A 200 answer without `response` is a failure, never "no data". */
  async function read(name: string, params: Params = {}): Promise<unknown> {
    const path = `/api/v2/${name}`
    assertAllowed(path)
    // Spaced out so these jobs never use up the call limit the order sync needs.
    if (called) await pause()
    called = true
    const { response } = await shopee.request("GET", path, auth, { params })
    if (response === undefined || response === null) {
      throw new ShopeeApiError("http_malformed", `Shopee API ${path}: response is missing`)
    }
    return response
  }

  async function readObject(name: string, params: Params = {}): Promise<Raw> {
    return (await read(name, params)) as Raw
  }

  async function listItemIds(status: string): Promise<number[]> {
    const ids: number[] = []
    for (let offset = 0; ; ) {
      const page = await readObject("product/get_item_list", { offset, page_size: PAGE_SIZE, item_status: status })
      // Shopee leaves the list out when no listing has this status.
      if (page.item === undefined && page.total_count === 0) return ids
      ids.push(...rows(page.item, "listings").map((item) => num(item.item_id)))
      if (!page.has_next_page) return ids
      const next = num(page.next_offset)
      if (next <= offset) throw new ShopeeApiError("http_malformed_cursor", "Shopee listing pages did not move forward")
      offset = next
    }
  }

  /** Shopee leaves out listings, options and prices that no longer exist, so those are simply unknown. */
  async function readDiscountPrices(discountId: number): Promise<Discount["prices"]> {
    const prices: Discount["prices"] = []
    const add = (itemId: number, modelId: number, promotionPrice: unknown) => {
      const price = Math.round(num(promotionPrice))
      if (price > 0) prices.push({ itemId, modelId, price })
    }
    for (let page = 1; ; page++) {
      const answer = await readObject("discount/get_discount", { discount_id: discountId, page_no: page, page_size: PAGE_SIZE })
      const none = answer.item_list === undefined && answer.more === false
      for (const item of none ? [] : rows(answer.item_list, "discounted listings")) {
        const itemId = num(item.item_id)
        const models = Array.isArray(item.model_list) ? (item.model_list as Raw[]) : []
        if (models.length === 0) add(itemId, 0, item.item_promotion_price)
        for (const model of models) add(itemId, num(model.model_id), model.model_promotion_price)
      }
      if (!answer.more) return prices
    }
  }

  return {
    async getBalance(): Promise<number> {
      const { total_balance: balance } = await readObject("ads/get_total_balance")
      if (typeof balance !== "number") {
        throw new ShopeeApiError("http_malformed", "Shopee API ads/get_total_balance: balance is missing")
      }
      return Math.round(balance)
    },

    async getAutoTopUp(): Promise<boolean> {
      return (await readObject("ads/get_shop_toggle_info")).auto_top_up === true
    },

    async listCampaigns(): Promise<Campaign[]> {
      const ids: number[] = []
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await readObject("ads/get_product_level_campaign_id_list", { ad_type: "all", offset, limit: PAGE_SIZE })
        ids.push(...rows(page.campaign_list, "campaigns").map((campaign) => num(campaign.campaign_id)))
        if (!page.has_next_page) break
      }
      const campaigns: Campaign[] = []
      for (const batch of chunk(ids, CAMPAIGN_BATCH)) {
        const page = await readObject("ads/get_product_level_campaign_setting_info", {
          info_type_list: "1",
          campaign_id_list: batch.join(","),
        })
        for (const campaign of rows(page.campaign_list, "campaign settings")) {
          const info = (campaign.common_info ?? {}) as Raw
          campaigns.push({
            campaignId: num(campaign.campaign_id),
            itemIds: (Array.isArray(info.item_id_list) ? info.item_id_list : []).map(num),
            name: text(info.ad_name),
            status: text(info.campaign_status),
            adType: text(info.ad_type),
            biddingMethod: text(info.bidding_method),
            dailyBudget: Math.round(num(info.campaign_budget)),
          })
        }
      }
      return campaigns
    },

    async getShopAdDays(from: string, to: string): Promise<AdDay[]> {
      return rows(await read("ads/get_all_cpc_ads_daily_performance", dateRange(from, to)), "ad days").map(toAdDay)
    },

    async getCampaignAdDays(ids: number[], from: string, to: string): Promise<CampaignDay[]> {
      const range = dateRange(from, to)
      const days: CampaignDay[] = []
      for (const batch of chunk(ids, CAMPAIGN_BATCH)) {
        const response = await read("ads/get_product_campaign_daily_performance", {
          ...range,
          campaign_id_list: batch.join(","),
        })
        // Documented as an object, answered as an array holding one shop.
        for (const shop of Array.isArray(response) ? (response as Raw[]) : [response as Raw]) {
          for (const campaign of rows(shop.campaign_list, "campaigns")) {
            const campaignId = num(campaign.campaign_id)
            days.push(...rows(campaign.metrics_list, "campaign days").map((day) => ({ campaignId, ...toAdDay(day) })))
          }
        }
      }
      return days
    },

    async listListings(): Promise<Listing[]> {
      const ids: number[] = []
      for (const status of LISTING_STATUSES) ids.push(...(await listItemIds(status)))
      const listings: Listing[] = []
      for (const batch of chunk(ids, ITEM_BATCH)) {
        const params = { item_id_list: batch.join(",") }
        const base = await readObject("product/get_item_base_info", params)
        const extra = await readObject("product/get_item_extra_info", params)
        const counts = new Map(rows(extra.item_list, "listing counts").map((item) => [num(item.item_id), item]))
        for (const item of rows(base.item_list, "listing details")) {
          const itemId = num(item.item_id)
          const count = counts.get(itemId)
          // Without its counts the reading would wrongly look like zero views.
          if (!count) continue
          listings.push({
            itemId,
            name: text(item.item_name),
            status: text(item.item_status),
            views: num(count.views),
            likes: num(count.likes),
            sold: num(count.sale),
            rating: num(count.rating_star),
            reviewCount: num(count.comment_count),
          })
        }
      }
      return listings
    },

    /** What every option of the live listings costs now, or only of the listings given. */
    async listModelPrices(itemIds?: number[]): Promise<ModelPrice[]> {
      const prices: ModelPrice[] = []
      for (const batch of chunk(itemIds ?? (await listItemIds("NORMAL")), ITEM_BATCH)) {
        const base = await readObject("product/get_item_base_info", { item_id_list: batch.join(",") })
        for (const item of rows(base.item_list, "listing details")) {
          const itemId = num(item.item_id)
          if (!item.has_model) {
            prices.push(toModelPrice(itemId, 0, item))
            continue
          }
          const { model } = await readObject("product/get_model_list", { item_id: itemId })
          prices.push(...rows(model, "options").map((option) => toModelPrice(itemId, num(option.model_id), option)))
        }
      }
      return prices
    },

    /** Scheduled and running discounts, and those that ended after `since`. */
    async listDiscounts(since: Date): Promise<Discount[]> {
      // By ID, and in this order: one that starts or ends meanwhile is seen twice, never missed.
      const discounts = new Map<number, Discount>()
      for (const status of ["upcoming", "ongoing", "expired"]) {
        for (let page = 1; ; page++) {
          const answer = await readObject("discount/get_discount_list", {
            discount_status: status,
            page_no: page,
            page_size: PAGE_SIZE,
          })
          // Shopee leaves the list out when there are none.
          const none = answer.discount_list === undefined && answer.more === false
          for (const raw of none ? [] : rows(answer.discount_list, "discounts")) {
            const discountId = num(raw.discount_id)
            const endAt = new Date(num(raw.end_time) * 1000)
            if (status === "expired" && endAt <= since) continue
            discounts.set(discountId, {
              discountId,
              name: text(raw.discount_name),
              startAt: new Date(num(raw.start_time) * 1000),
              endAt,
              prices: await readDiscountPrices(discountId),
            })
          }
          if (!answer.more) break
        }
      }
      return [...discounts.values()]
    },

    async getReviewPage(cursor: string): Promise<{ reviews: Review[]; nextCursor: string | null }> {
      const page = await readObject("product/get_comment", { cursor, page_size: PAGE_SIZE })
      return {
        // Only these fields leave this function: Shopee also sends who wrote it and the order number.
        reviews: rows(page.item_comment_list, "reviews").map((comment) => {
          const models = Array.isArray(comment.model_id_list) ? comment.model_id_list : []
          return {
            commentId: num(comment.comment_id),
            itemId: num(comment.item_id),
            modelId: num(models[0]) || num(comment.model_id) || null,
            stars: num(comment.rating_star),
            body: text(comment.comment).trim() || null,
            createdAt: new Date(num(comment.create_time) * 1000),
          }
        }),
        nextCursor: page.more ? text(page.next_cursor) || null : null,
      }
    },

    /** Null for an order without a buyer. Orders Shopee leaves out of its answer are not in the map. */
    async getBuyerIds(orderSns: string[]): Promise<Map<string, number | null>> {
      const buyers = new Map<string, number | null>()
      for (const batch of chunk(orderSns, ORDER_BATCH)) {
        const page = await readObject("order/get_order_detail", {
          order_sn_list: batch.join(","),
          response_optional_fields: "buyer_user_id",
        })
        for (const order of rows(page.order_list, "orders")) {
          buyers.set(text(order.order_sn), num(order.buyer_user_id) || null)
        }
      }
      return buyers
    },

    /** What each order bought, and which lines came from an add-on deal. */
    async getOrderLines(orderSns: string[]): Promise<Map<string, OrderLine[]>> {
      const orders = new Map<string, OrderLine[]>()
      for (const batch of chunk(orderSns, ORDER_BATCH)) {
        const page = await readObject("order/get_order_detail", {
          order_sn_list: batch.join(","),
          response_optional_fields: "item_list",
        })
        for (const order of rows(page.order_list, "orders")) {
          orders.set(
            text(order.order_sn),
            rows(order.item_list, "order lines").map((line) => ({
              itemId: num(line.item_id),
              modelId: num(line.model_id),
              dealId: line.add_on_deal ? num(line.add_on_deal_id) : null,
              isExtra: Boolean(line.add_on_deal) && !line.main_item,
              quantity: num(line.model_quantity_purchased),
              price: num(line.model_discounted_price),
            }))
          )
        }
      }
      return orders
    },

    /** How many times a voucher was used. */
    async getVoucherUse(voucherId: number): Promise<number> {
      return num((await readObject("voucher/get_voucher", { voucher_id: voucherId })).current_usage)
    },

    async getKeywords(itemId: number): Promise<Keyword[]> {
      const page = await readObject("ads/get_recommended_keyword_list", { item_id: itemId })
      // Shopee's documentation calls this list suggested_keywords; its answers do not.
      return rows(page.suggested_keyword_list, "keywords").map((keyword) => ({
        keyword: text(keyword.keyword),
        searchVolume: num(keyword.search_volume),
        suggestedBid: Math.round(num(keyword.suggested_bid)),
        qualityScore: num(keyword.quality_score),
      }))
    },
  }
}

export type InsightsClient = ReturnType<typeof createInsightsClient>
