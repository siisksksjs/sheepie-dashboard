import { describe, expect, it } from "vitest"

import { ShopeeApiError } from "../client"
import { ALLOWED_PATHS, assertAllowed, createInsightsClient } from "./client"

const auth = { shopId: 1, accessToken: "tok" }
type Params = Record<string, string | number>
type Call = { method: string; name: string; params: Params }

function setup(respond: (name: string, params: Params) => unknown) {
  const calls: Call[] = []
  const log: string[] = []
  const request = async (method: "GET" | "POST", path: string, _auth: unknown, options: { params?: Params } = {}) => {
    const name = path.replace("/api/v2/", "")
    calls.push({ method, name, params: options.params ?? {} })
    log.push("call")
    return respond(name, options.params ?? {}) as Record<string, unknown>
  }
  const pause = async () => void log.push("wait")
  return { calls, log, client: createInsightsClient({ request }, auth, pause) }
}

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => i + from)

describe("read-only guard", () => {
  it("allows exactly 16 reading endpoints", () => {
    expect(ALLOWED_PATHS.size).toBe(16)
    for (const path of ALLOWED_PATHS) expect(path.split("/").pop()).toMatch(/^get_/)
  })

  it("refuses anything else", () => {
    expect(() => assertAllowed("/api/v2/product/update_stock")).toThrow(
      "Shopee endpoint not allowed: /api/v2/product/update_stock"
    )
    expect(() => assertAllowed("/api/v2/auth/access_token/get")).toThrow(/not allowed/)
  })

  it("every method only sends GET requests to allowed endpoints", async () => {
    const responses: Record<string, unknown> = {
      "ads/get_total_balance": { response: { total_balance: 5 } },
      "ads/get_shop_toggle_info": { response: { auto_top_up: false } },
      "ads/get_product_level_campaign_id_list": { response: { campaign_list: [{ campaign_id: 1 }] } },
      "ads/get_product_level_campaign_setting_info": { response: { campaign_list: [] } },
      "ads/get_all_cpc_ads_daily_performance": { response: [] },
      "ads/get_product_campaign_daily_performance": { response: [] },
      "ads/get_recommended_keyword_list": { response: { suggested_keyword_list: [] } },
      "product/get_item_list": { response: { item: [{ item_id: 1 }] } },
      "product/get_item_base_info": { response: { item_list: [{ item_id: 1, has_model: true }] } },
      "product/get_model_list": { response: { model: [] } },
      "discount/get_discount_list": { response: { discount_list: [{ discount_id: 1, end_time: 1797315772 }], more: false } },
      "discount/get_discount": { response: { item_list: [], more: false } },
      "product/get_item_extra_info": { response: { item_list: [] } },
      "product/get_comment": { response: { item_comment_list: [], more: false } },
      "order/get_order_detail": { response: { order_list: [] } },
      "voucher/get_voucher": { response: { current_usage: 3 } },
    }
    const { calls, client } = setup((name) => responses[name])
    expect(await client.getVoucherUse(5)).toBe(3)
    await client.getBalance()
    await client.getAutoTopUp()
    await client.listCampaigns()
    await client.getShopAdDays("2026-12-01", "2026-12-02")
    await client.getCampaignAdDays([1], "2026-12-01", "2026-12-02")
    await client.listListings()
    await client.getReviewPage("")
    await client.getBuyerIds(["SN"])
    await client.getKeywords(1)
    await client.getOrderLines(["SN"])
    await client.listModelPrices()
    await client.listDiscounts(new Date(0))
    expect(new Set(calls.map((c) => `/api/v2/${c.name}`))).toEqual(ALLOWED_PATHS)
    expect(calls.every((c) => c.method === "GET")).toBe(true)
  })
})

describe("ads", () => {
  it("converts dates both ways and rounds money to whole rupiah", async () => {
    const { calls, client } = setup(() => ({
      response: [
        {
          date: "17-11-2026", expense: 350000.4, impression: 4410, clicks: 161,
          direct_order: 4, direct_gmv: 1232000, broad_order: 7, broad_gmv: 2150000,
        },
      ],
    }))
    expect(await client.getShopAdDays("2026-11-17", "2026-12-14")).toEqual([
      {
        date: "2026-11-17", spend: 350000, impressions: 4410, clicks: 161,
        directOrders: 4, directGmv: 1232000, broadOrders: 7, broadGmv: 2150000,
      },
    ])
    expect(calls[0].params).toEqual({ start_date: "17-11-2026", end_date: "14-12-2026" })
  })

  it("refuses a single-day range before calling Shopee", async () => {
    const { calls, client } = setup(() => ({ response: [] }))
    await expect(client.getShopAdDays("2026-12-01", "2026-12-01")).rejects.toThrow(/start and end/)
    await expect(client.getCampaignAdDays([1], "2026-12-01", "2026-12-01")).rejects.toThrow(/start and end/)
    expect(calls).toHaveLength(0)
  })

  it("asks for campaigns 100 at a time", async () => {
    const { calls, client } = setup(() => ({ response: [] }))
    await client.getCampaignAdDays(range(130), "2026-12-01", "2026-12-02")
    expect(calls.map((c) => String(c.params.campaign_id_list).split(",").length)).toEqual([100, 30])
  })

  it.each([
    ["an array holding the shop", (shop: unknown) => [shop]],
    ["a bare shop object", (shop: unknown) => shop],
  ])("reads campaign days from %s", async (_label, wrap) => {
    const shop = {
      shop_id: 1,
      campaign_list: [{ campaign_id: 9, metrics_list: [{ date: "14-12-2026", expense: 54328, clicks: 3 }] }],
    }
    const { client } = setup(() => ({ response: wrap(shop) }))
    expect(await client.getCampaignAdDays([9], "2026-12-13", "2026-12-14")).toEqual([
      {
        campaignId: 9, date: "2026-12-14", spend: 54328, impressions: 0, clicks: 3,
        directOrders: 0, directGmv: 0, broadOrders: 0, broadGmv: 0,
      },
    ])
  })

  it("pages through campaigns and reads their settings", async () => {
    const { client } = setup((name, params) => {
      if (name === "ads/get_product_level_campaign_id_list")
        return Number(params.offset) === 0
          ? { response: { has_next_page: true, campaign_list: [{ campaign_id: 1 }] } }
          : { response: { has_next_page: false, campaign_list: [{ campaign_id: 2 }] } }
      return {
        response: {
          campaign_list: String(params.campaign_id_list).split(",").map((id) => ({
            campaign_id: Number(id),
            common_info: {
              ad_type: "manual", ad_name: `Ad ${id}`, campaign_status: "ongoing",
              bidding_method: "auto", campaign_budget: 150000, item_id_list: [77],
            },
          })),
        },
      }
    })
    expect(await client.listCampaigns()).toEqual(
      [1, 2].map((id) => ({
        campaignId: id, itemIds: [77], name: `Ad ${id}`, status: "ongoing",
        adType: "manual", biddingMethod: "auto", dailyBudget: 150000,
      }))
    )
  })
})

describe("pace", () => {
  it("waits between calls, not before the first", async () => {
    const { log, client } = setup(() => ({ response: [] }))
    await client.getCampaignAdDays(range(130), "2026-12-01", "2026-12-02")
    await client.getShopAdDays("2026-12-01", "2026-12-02")
    expect(log).toEqual(["call", "wait", "call", "wait", "call"])
  })
})

describe("malformed answers", () => {
  it("fail instead of looking like empty data", async () => {
    const { client } = setup(() => ({ request_id: "x" }))
    for (const attempt of [
      client.getBalance(),
      client.getShopAdDays("2026-12-01", "2026-12-02"),
      client.getCampaignAdDays([1], "2026-12-01", "2026-12-02"),
      client.listListings(),
      client.getReviewPage(""),
      client.getBuyerIds(["SN"]),
    ]) {
      const error = await attempt.catch((e) => e)
      expect(error).toBeInstanceOf(ShopeeApiError)
      expect(error.code).toBe("http_malformed")
    }
  })
})

describe("answers without their list", () => {
  const ids = { response: { campaign_list: [{ campaign_id: 1 }] } }
  const items = { response: { item: [{ item_id: 1 }], has_next_page: false } }

  it.each<[string, (client: ReturnType<typeof setup>["client"]) => Promise<unknown>, (name: string) => unknown]>([
    ["shop ad days", (c) => c.getShopAdDays("2026-12-01", "2026-12-02"), () => ({ response: {} })],
    ["campaign ad days", (c) => c.getCampaignAdDays([1], "2026-12-01", "2026-12-02"), () => ({ response: {} })],
    ["campaign IDs", (c) => c.listCampaigns(), () => ({ response: {} })],
    ["campaign settings", (c) => c.listCampaigns(), (name) => (name.endsWith("id_list") ? ids : { response: {} })],
    ["listing IDs", (c) => c.listListings(), () => ({ response: {} })],
    ["listing details", (c) => c.listListings(), (name) => (name.endsWith("item_list") ? items : { response: {} })],
    ["reviews", (c) => c.getReviewPage(""), () => ({ response: {} })],
    ["buyers", (c) => c.getBuyerIds(["SN"]), () => ({ response: {} })],
    ["keywords", (c) => c.getKeywords(1), () => ({ response: { suggested_keywords: [{ keyword: "x" }] } })],
  ])("%s: fail instead of looking like no data", async (_label, attempt, respond) => {
    const error = await attempt(setup(respond).client).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ShopeeApiError)
    expect(error).toMatchObject({ code: "http_malformed" })
  })
})

describe("listings", () => {
  it("reads live and unlisted listings with their counts", async () => {
    const { calls, client } = setup((name, params) => {
      if (name === "product/get_item_list")
        return params.item_status === "NORMAL"
          ? { response: { item: range(60).map((item_id) => ({ item_id })), has_next_page: false } }
          : { response: { total_count: 0, has_next_page: false } }
      const ids = String(params.item_id_list).split(",").map(Number)
      return name === "product/get_item_base_info"
        ? { response: { item_list: ids.map((id) => ({ item_id: id, item_name: `L${id}`, item_status: "NORMAL" })) } }
        : { response: { item_list: ids.map((id) => ({ item_id: id, views: 9, likes: 2, sale: 1, rating_star: 4.96, comment_count: 3 })) } }
    })
    const listings = await client.listListings()
    expect(listings).toHaveLength(60)
    expect(listings[0]).toEqual({
      itemId: 1, name: "L1", status: "NORMAL", views: 9, likes: 2, sold: 1, rating: 4.96, reviewCount: 3,
    })
    const detailCalls = calls.filter((c) => c.name === "product/get_item_extra_info")
    expect(detailCalls.map((c) => String(c.params.item_id_list).split(",").length)).toEqual([50, 10])
  })
})

describe("reviews", () => {
  it("keeps the review and drops who wrote it", async () => {
    const { client } = setup(() => ({
      response: {
        more: true,
        next_cursor: "100",
        item_comment_list: [
          {
            comment_id: 5, item_id: 7, model_id: 0, model_id_list: [70], rating_star: 5,
            comment: "  ", create_time: 1797315772, buyer_username: "someone", order_sn: "SN1",
          },
        ],
      },
    }))
    const page = await client.getReviewPage("")
    expect(page.nextCursor).toBe("100")
    expect(page.reviews).toEqual([
      { commentId: 5, itemId: 7, modelId: 70, stars: 5, body: null, createdAt: new Date(1797315772000) },
    ])
  })

  it("ends when Shopee has no more", async () => {
    const { client } = setup(() => ({ response: { more: false, next_cursor: "", item_comment_list: [] } }))
    expect(await client.getReviewPage("100")).toEqual({ reviews: [], nextCursor: null })
  })
})

describe("buyers", () => {
  it("asks only for the buyer ID, 50 orders at a time", async () => {
    const { calls, client } = setup((_name, params) => ({
      response: {
        order_list: String(params.order_sn_list).split(",").map((order_sn, i) => ({
          order_sn, ...(i === 0 ? {} : { buyer_user_id: 900 + i }),
        })).slice(0, 45),
      },
    }))
    const buyers = await client.getBuyerIds(range(60).map((n) => `SN${n}`))
    expect(calls.map((c) => String(c.params.order_sn_list).split(",").length)).toEqual([50, 10])
    expect(calls[0].params.response_optional_fields).toBe("buyer_user_id")
    // No buyer is an answer; an order Shopee left out is not.
    expect(buyers.get("SN1")).toBeNull()
    expect(buyers.has("SN50")).toBe(false)
    expect(buyers.get("SN2")).toBe(901)
  })
})

describe("keywords", () => {
  it("maps suggestions", async () => {
    const { client } = setup(() => ({
      response: { suggested_keyword_list: [{ keyword: "bantal", quality_score: 10, search_volume: 791760, suggested_bid: 200 }] },
    }))
    expect(await client.getKeywords(1)).toEqual([
      { keyword: "bantal", searchVolume: 791760, suggestedBid: 200, qualityScore: 10 },
    ])
  })
})

describe("prices", () => {
  const option = (model_id: number, original: unknown, current: unknown, stock = 5) => ({
    model_id, model_name: "Blue,Single", price_info: [{ original_price: original, current_price: current }],
    stock_info_v2: { summary_info: { total_available_stock: stock } },
  })
  const shop = (base: unknown[], models: unknown) =>
    setup((name) => {
      if (name === "product/get_item_list") return { response: { item: [{ item_id: 10 }, { item_id: 20 }], has_next_page: false } }
      if (name === "product/get_item_base_info") return { response: { item_list: base } }
      return { response: models }
    })

  it("reads every option of live listings, and the listing's own price when it has none", async () => {
    const { calls, client } = shop(
      [
        { item_id: 10, has_model: true },
        { item_id: 20, has_model: false, ...option(0, 306000, 299000.4, 90), item_name: "Kit" },
      ],
      { model: [option(1, 289000, 218000, 46), option(2, 578000, 578000)] }
    )
    expect(await client.listModelPrices()).toEqual([
      { itemId: 10, modelId: 1, originalPrice: 289000, currentPrice: 218000, stock: 46 },
      { itemId: 10, modelId: 2, originalPrice: 578000, currentPrice: 578000, stock: 5 },
      { itemId: 20, modelId: 0, originalPrice: 306000, currentPrice: 299000, stock: 90 },
    ])
    expect(calls.filter((c) => c.name === "product/get_item_list").map((c) => c.params.item_status)).toEqual(["NORMAL"])
    expect(calls.filter((c) => c.name === "product/get_model_list").map((c) => c.params.item_id)).toEqual([10])
  })

  it("reads only the listings asked for", async () => {
    const { calls, client } = shop([{ item_id: 10, has_model: true }], { model: [option(1, 289000, 218000, 46)] })
    expect(await client.listModelPrices([10])).toEqual([{ itemId: 10, modelId: 1, originalPrice: 289000, currentPrice: 218000, stock: 46 }])
    expect(calls.map((c) => c.name)).toEqual(["product/get_item_base_info", "product/get_model_list"])
    expect(calls[0].params.item_id_list).toBe("10")
  })

  it.each([
    ["price", { ...option(1, 289000, undefined) }],
    ["price", { ...option(1, 289000, 0) }],
    ["price", { model_id: 1, stock_info_v2: { summary_info: { total_available_stock: 5 } } }],
    ["stock", { model_id: 1, price_info: [{ original_price: 1, current_price: 1 }] }],
  ])("fails when an option comes without its %s, instead of reading it as zero", async (what, broken) => {
    const { client } = shop([{ item_id: 10, has_model: true }], { model: [broken] })
    await expect(client.listModelPrices()).rejects.toThrow(`Shopee sent an option without its ${what}`)
  })
})

describe("discounts", () => {
  const SINCE = new Date("2026-12-01T00:00:00Z")
  const at = (iso: string) => Date.parse(iso) / 1000

  it("reads scheduled and running ones and those that ended since, with their prices", async () => {
    const { calls, client } = setup((name, params) => {
      if (name === "discount/get_discount_list") {
        if (params.discount_status === "upcoming") return { response: { more: false } }
        if (params.discount_status === "ongoing") {
          return {
            response: {
              discount_list: [{ discount_id: 1, discount_name: "promo calmi", start_time: at("2026-11-27T00:00:00Z"), end_time: at("2027-05-01T00:00:00Z") }],
              more: false,
            },
          }
        }
        return Number(params.page_no) === 1
          ? { response: { discount_list: [{ discount_id: 2, discount_name: "old", start_time: 1, end_time: at("2026-11-30T23:59:59Z") }], more: true } }
          : { response: { discount_list: [{ discount_id: 3, discount_name: "12.12", start_time: 1, end_time: at("2026-12-13T00:00:00Z") }], more: false } }
      }
      return params.discount_id === 1 && Number(params.page_no) === 1
        ? { response: { item_list: [{ item_id: 10, model_list: [{ model_id: 1, model_promotion_price: 88000 }, { model_id: 2, model_promotion_price: 166000 }] }], more: true } }
        : { response: { item_list: [{ item_id: 20, item_promotion_price: 50000 }], more: false } }
    })
    expect(await client.listDiscounts(SINCE)).toEqual([
      {
        discountId: 1, name: "promo calmi", startAt: new Date("2026-11-27T00:00:00Z"), endAt: new Date("2027-05-01T00:00:00Z"),
        prices: [{ itemId: 10, modelId: 1, price: 88000 }, { itemId: 10, modelId: 2, price: 166000 }, { itemId: 20, modelId: 0, price: 50000 }],
      },
      { discountId: 3, name: "12.12", startAt: new Date(1000), endAt: new Date("2026-12-13T00:00:00Z"), prices: [{ itemId: 20, modelId: 0, price: 50000 }] },
    ])
    expect(calls.filter((c) => c.name === "discount/get_discount").map((c) => c.params.discount_id)).toEqual([1, 1, 3])
    expect([...new Set(calls.filter((c) => c.name === "discount/get_discount_list").map((c) => c.params.discount_status))]).toEqual([
      "upcoming", "ongoing", "expired",
    ])
  })

  // All seen on the real shop, for discounts whose listings or options are gone.
  it.each([
    ["no listings", { more: false }, []],
    ["a listing without its options", { more: false, item_list: [{ item_id: 10, item_promotion_price: 0 }] }, []],
    [
      "an option without its price",
      { more: false, item_list: [{ item_id: 10, model_list: [{ model_id: 1 }, { model_id: 2, model_promotion_price: 5000 }] }] },
      [{ itemId: 10, modelId: 2, price: 5000 }],
    ],
  ])("leaves out what it does not know when a discount comes with %s", async (_what, detail, prices) => {
    const { client } = setup((name, params) => {
      if (name === "discount/get_discount") return { response: detail }
      if (params.discount_status !== "expired") return { response: { more: false } }
      return { response: { discount_list: [{ discount_id: 2, discount_name: "old", start_time: 1, end_time: at("2026-12-13T00:00:00Z") }], more: false } }
    })
    expect((await client.listDiscounts(SINCE)).map((discount) => discount.prices)).toEqual([prices])
  })

  it("keeps a discount once when it starts or ends while being read", async () => {
    const { client } = setup((name) =>
      name === "discount/get_discount"
        ? { response: { item_list: [], more: false } }
        : { response: { discount_list: [{ discount_id: 7, discount_name: "x", start_time: 1, end_time: at("2026-12-20T00:00:00Z") }], more: false } }
    )
    expect(await client.listDiscounts(SINCE)).toHaveLength(1)
  })

  it("accepts an answer without a list only when Shopee says there is no more", async () => {
    expect(await setup(() => ({ response: { more: false } })).client.listDiscounts(SINCE)).toEqual([])
    await expect(setup(() => ({ response: {} })).client.listDiscounts(SINCE)).rejects.toThrow("without its discounts")
  })
})

describe("order lines", () => {
  it("says which lines came from an add-on deal, and asks for nothing about the buyer", async () => {
    const { calls, client } = setup(() => ({
      response: {
        order_list: [
          {
            order_sn: "SN1",
            item_list: [
              { item_id: 10, model_id: 1, add_on_deal: true, add_on_deal_id: 77, main_item: true, model_quantity_purchased: 1, model_discounted_price: 838000 },
              { item_id: 20, model_id: 2, add_on_deal: true, add_on_deal_id: 77, main_item: false, model_quantity_purchased: 2, model_discounted_price: 179000 },
              { item_id: 30, model_id: 3, add_on_deal: false, add_on_deal_id: 0, main_item: false, model_quantity_purchased: 1, model_discounted_price: 88000 },
            ],
          },
        ],
      },
    }))
    expect(await client.getOrderLines(["SN1"])).toEqual(
      new Map([
        ["SN1", [
          { itemId: 10, modelId: 1, dealId: 77, isExtra: false, quantity: 1, price: 838000 },
          { itemId: 20, modelId: 2, dealId: 77, isExtra: true, quantity: 2, price: 179000 },
          { itemId: 30, modelId: 3, dealId: null, isExtra: false, quantity: 1, price: 88000 },
        ]],
      ])
    )
    expect(calls[0].params).toEqual({ order_sn_list: "SN1", response_optional_fields: "item_list" })
  })
})
