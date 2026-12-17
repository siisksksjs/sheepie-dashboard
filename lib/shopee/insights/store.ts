import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { AdDay, AdMetrics, Campaign, CampaignDay, Discount, Keyword, Listing, ModelPrice, Review } from "./client"

export type RunResult = { status: "ok" | "failed" | "skipped"; message?: string; cursor?: unknown }

/** When orders count for an offer of checkout extras, and what its main products are. */
export type OfferWindow = { id: string; dealId: number; from: Date; until: Date; mainItemIds: number[] }
export type ExtrasSale = {
  orderId: string
  offerId: string
  itemId: number
  modelId: number
  isExtra: boolean
  quantity: number
  price: number
}

/** Reads and writes the insights tables. Every save is an upsert, so running a job twice is safe. */
export interface InsightsStore {
  saveCampaigns(rows: Campaign[], seenAt: Date): Promise<void>
  saveCampaignDays(rows: CampaignDay[]): Promise<void>
  saveShopAdDays(rows: AdDay[]): Promise<void>
  /** `autoTopUp` is null when that setting was not read. */
  saveBalance(readAt: Date, balance: number, autoTopUp: boolean | null): Promise<void>
  saveListings(date: string, rows: Listing[]): Promise<void>
  /** `added` counts reviews that were not stored before. */
  saveReviews(rows: Review[]): Promise<{ added: number }>
  saveKeywords(week: string, itemId: number, rows: Keyword[]): Promise<void>
  /** Synced Shopee orders with no buyer row yet, oldest first. */
  ordersWithoutBuyer(limit: number): Promise<{ id: string; orderSn: string }[]>
  saveBuyers(rows: { orderId: string; buyerKey: string | null }[]): Promise<void>
  /** These two keep only this reading: rows it does not have are dropped. */
  saveModelPrices(readAt: Date, rows: ModelPrice[]): Promise<void>
  saveDiscounts(readAt: Date, rows: Discount[]): Promise<void>
  /** Offers of checkout extras that reached Shopee. */
  offerWindows(): Promise<OfferWindow[]>
  shopeeOrdersSince(since: Date): Promise<{ id: string; orderSn: string; createdAt: Date }[]>
  saveExtrasSales(rows: ExtrasSale[]): Promise<void>
  /** Vouchers that ran at some time in this period. */
  vouchersBetween(from: Date, to: Date): Promise<{ id: string; voucherId: number }[]>
  saveVoucherUse(id: string, used: number): Promise<void>
  /** Listings that were live at the latest reading. */
  liveListingIds(): Promise<number[]>
  startRun(job: string, part: string, runDate: string): Promise<number>
  finishRun(id: number, result: RunResult): Promise<void>
  partIsDone(part: string, runDate: string): Promise<boolean>
  /** Where the part's long first read got to; null before it started. */
  lastCursor(part: string): Promise<unknown>
}

const CHUNK = 500

function fail(action: string, error: { message: string }): never {
  throw new Error(`Insights store ${action} failed: ${error.message}`)
}

function metricColumns(day: AdMetrics) {
  return {
    spend: day.spend,
    impressions: day.impressions,
    clicks: day.clicks,
    direct_orders: day.directOrders,
    direct_gmv: day.directGmv,
    broad_orders: day.broadOrders,
    broad_gmv: day.broadGmv,
    updated_at: new Date().toISOString(),
  }
}

export function createInsightsStore(supabase: SupabaseClient): InsightsStore {
  async function upsert(table: string, rows: Record<string, unknown>[], onConflict: string): Promise<void> {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + CHUNK), { onConflict })
      if (error) fail(`save ${table}`, error)
    }
  }
  async function dropOlder(table: string, readAt: string): Promise<void> {
    const { error } = await supabase.from(table).delete().lt("read_at", readAt)
    if (error) fail(`drop older ${table}`, error)
  }

  return {
    saveCampaigns: (rows, seenAt) =>
      upsert(
        "shopee_ad_campaigns",
        rows.map((row) => ({
          campaign_id: row.campaignId,
          item_ids: row.itemIds,
          name: row.name,
          status: row.status,
          ad_type: row.adType,
          bidding_method: row.biddingMethod,
          daily_budget: row.dailyBudget,
          last_seen_at: seenAt.toISOString(),
        })),
        "campaign_id"
      ),

    saveCampaignDays: (rows) =>
      upsert(
        "shopee_ad_daily",
        rows.map((row) => ({ campaign_id: row.campaignId, date: row.date, ...metricColumns(row) })),
        "campaign_id,date"
      ),

    saveShopAdDays: (rows) =>
      upsert("shopee_ad_shop_daily", rows.map((row) => ({ date: row.date, ...metricColumns(row) })), "date"),

    saveBalance: (readAt, balance, autoTopUp) =>
      upsert("shopee_ad_balance", [{ read_at: readAt.toISOString(), balance, auto_top_up: autoTopUp }], "read_at"),

    saveListings: (date, rows) =>
      upsert(
        "shopee_listing_daily",
        rows.map((row) => ({
          item_id: row.itemId,
          date,
          item_name: row.name,
          status: row.status,
          views: row.views,
          likes: row.likes,
          sold: row.sold,
          rating: Math.round(row.rating * 100) / 100,
          review_count: row.reviewCount,
        })),
        "item_id,date"
      ),

    async saveReviews(rows) {
      if (rows.length === 0) return { added: 0 }
      const { data, error } = await supabase
        .from("shopee_reviews")
        .select("comment_id")
        .in("comment_id", rows.map((row) => row.commentId))
      if (error) fail("read shopee_reviews", error)
      await upsert(
        "shopee_reviews",
        rows.map((row) => ({
          comment_id: row.commentId,
          item_id: row.itemId,
          model_id: row.modelId,
          stars: row.stars,
          body: row.body,
          created_at: row.createdAt.toISOString(),
        })),
        "comment_id"
      )
      return { added: rows.length - (data?.length ?? 0) }
    },

    saveKeywords: (week, itemId, rows) =>
      upsert(
        "shopee_keywords",
        rows.map((row) => ({
          item_id: itemId,
          keyword: row.keyword,
          week,
          search_volume: row.searchVolume,
          suggested_bid: row.suggestedBid,
          quality_score: row.qualityScore,
        })),
        "item_id,keyword,week"
      ),

    async ordersWithoutBuyer(limit) {
      const { data, error } = await supabase
        .from("orders")
        .select("id, order_id, shopee_order_buyers(order_id)")
        .eq("source", "shopee_api")
        .is("shopee_order_buyers", null)
        .order("external_created_at", { ascending: true })
        .limit(limit)
      if (error) fail("ordersWithoutBuyer", error)
      return (data ?? []).map((row) => ({ id: row.id as string, orderSn: row.order_id as string }))
    },

    saveBuyers: (rows) =>
      upsert("shopee_order_buyers", rows.map((row) => ({ order_id: row.orderId, buyer_key: row.buyerKey })), "order_id"),

    async saveModelPrices(readAt, rows) {
      const read_at = readAt.toISOString()
      await upsert(
        "shopee_model_prices",
        rows.map((row) => ({
          item_id: row.itemId,
          model_id: row.modelId,
          original_price: row.originalPrice,
          current_price: row.currentPrice,
          stock: row.stock,
          read_at,
        })),
        "item_id,model_id"
      )
      await dropOlder("shopee_model_prices", read_at)
    },

    async saveDiscounts(readAt, rows) {
      const read_at = readAt.toISOString()
      await upsert(
        "shopee_discounts",
        rows.map((row) => ({
          discount_id: row.discountId,
          name: row.name,
          start_at: row.startAt.toISOString(),
          end_at: row.endAt.toISOString(),
          prices: row.prices,
          read_at,
        })),
        "discount_id"
      )
      await dropOlder("shopee_discounts", read_at)
    },

    async offerWindows() {
      const { data, error } = await supabase
        .from("shopee_extras_offers")
        .select("id, deal_id, start_at, end_at, stopped_at, main_items")
        .not("deal_id", "is", null)
        .order("created_at")
      if (error) fail("offerWindows", error)
      return (data ?? []).map((row) => ({
        id: row.id as string,
        dealId: Number(row.deal_id),
        from: new Date(row.start_at),
        until: new Date(Math.min(Date.parse(row.end_at), Date.parse(row.stopped_at ?? row.end_at))),
        mainItemIds: (row.main_items as { itemId: number }[]).map((item) => Number(item.itemId)),
      }))
    },

    async shopeeOrdersSince(since) {
      const { data, error } = await fetchAllRows<{ id: string; order_id: string; external_created_at: string }>(() =>
        supabase
          .from("orders")
          .select("id, order_id, external_created_at")
          .eq("source", "shopee_api")
          .gte("external_created_at", since.toISOString())
          .order("external_created_at")
          .order("id")
      )
      if (error) fail("shopeeOrdersSince", error)
      return (data ?? []).map((row) => ({ id: row.id, orderSn: row.order_id, createdAt: new Date(row.external_created_at) }))
    },

    saveExtrasSales: (rows) =>
      upsert(
        "shopee_extras_sales",
        rows.map((row) => ({
          order_id: row.orderId,
          offer_id: row.offerId,
          item_id: row.itemId,
          model_id: row.modelId,
          is_extra: row.isExtra,
          quantity: row.quantity,
          price: row.price,
        })),
        "order_id,offer_id,item_id,model_id,is_extra"
      ),

    async vouchersBetween(from, to) {
      const { data, error } = await supabase
        .from("shopee_vouchers")
        .select("id, voucher_id, start_at, stopped_at")
        .not("voucher_id", "is", null)
        .gte("end_at", from.toISOString())
        .lte("start_at", to.toISOString())
        .order("created_at")
      if (error) fail("vouchersBetween", error)
      // One that was stopped before its start is deleted at Shopee.
      const ran = (data ?? []).filter((row) => row.stopped_at === null || Date.parse(row.stopped_at) > Date.parse(row.start_at))
      return ran.map((row) => ({ id: row.id as string, voucherId: Number(row.voucher_id) }))
    },

    async saveVoucherUse(id, used) {
      const { error } = await supabase.from("shopee_vouchers").update({ used }).eq("id", id)
      if (error) fail("saveVoucherUse", error)
    },

    async liveListingIds() {
      const latest = await supabase
        .from("shopee_listing_daily")
        .select("date")
        .order("date", { ascending: false })
        .limit(1)
        .maybeSingle<{ date: string }>()
      if (latest.error) fail("liveListingIds", latest.error)
      if (!latest.data) return []
      const { data, error } = await supabase
        .from("shopee_listing_daily")
        .select("item_id")
        .eq("date", latest.data.date)
        .eq("status", "NORMAL")
        .order("item_id")
      if (error) fail("liveListingIds", error)
      return (data ?? []).map((row) => Number(row.item_id))
    },

    async startRun(job, part, runDate) {
      const { data, error } = await supabase
        .from("shopee_insight_runs")
        .insert({ job, part, run_date: runDate, status: "running" })
        .select("id")
        .single<{ id: number }>()
      if (error) fail("startRun", error)
      return Number(data.id)
    },

    async finishRun(id, result) {
      const { error } = await supabase
        .from("shopee_insight_runs")
        .update({
          status: result.status,
          message: result.message ?? null,
          cursor: result.cursor ?? null,
          finished_at: new Date().toISOString(),
        })
        .eq("id", id)
      if (error) fail("finishRun", error)
    },

    async partIsDone(part, runDate) {
      const { data, error } = await supabase
        .from("shopee_insight_runs")
        .select("id")
        .eq("part", part)
        .eq("run_date", runDate)
        .eq("status", "ok")
        .limit(1)
      if (error) fail("partIsDone", error)
      return (data ?? []).length > 0
    },

    async lastCursor(part) {
      const { data, error } = await supabase
        .from("shopee_insight_runs")
        .select("cursor")
        .eq("part", part)
        .not("cursor", "is", null)
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle<{ cursor: unknown }>()
      if (error) fail("lastCursor", error)
      return data?.cursor ?? null
    },
  }
}
