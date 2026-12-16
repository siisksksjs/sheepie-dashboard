import { ShopeeApiError, type ShopeeAuth } from "../client"

/** The only Shopee endpoints that can change a promotion, and what is needed to check them. */
export const EXTRAS_PATHS = new Set([
  "add_add_on_deal",
  "add_add_on_deal_main_item",
  "add_add_on_deal_sub_item",
  "end_add_on_deal",
  "delete_add_on_deal",
  "get_add_on_deal",
  "get_add_on_deal_list",
  "get_add_on_deal_main_item",
  "get_add_on_deal_sub_item",
])

const DISCOUNT_DEAL = 0
const GIFT_DEAL = 1
const ENABLED = 1
const PAGE_SIZE = 100

export type DealExtra = { itemId: number; modelId: number; price: number; limit: number }
export type OpenDeal = { dealId: number; name: string; start: Date; end: Date }
export type DealRead = {
  name: string
  start: Date
  end: Date
  kind: "extra" | "gift" | "other"
  /** Extras or gifts one order may have. */
  perOrder: number
  /** Only a gift deal has one. */
  minSpend: number | null
  mainItemIds: number[]
  extras: DealExtra[]
}

type Raw = Record<string, unknown>
type ShopeeRequest = (
  method: "GET" | "POST",
  path: string,
  auth: ShopeeAuth,
  options?: { params?: Record<string, string | number>; body?: unknown }
) => Promise<Raw>

const seconds = (date: Date) => Math.floor(date.getTime() / 1000)
const date = (value: unknown) => new Date(Number(value) * 1000)

/** Shopee sends null for an empty list, so callers decide whether null may mean that. */
function rows(value: unknown, what: string): Raw[] {
  if (!Array.isArray(value)) throw new ShopeeApiError("http_malformed", `Shopee sent an answer without its ${what}`)
  return value as Raw[]
}

/** Shopee can accept a request and still refuse an item in it. */
function refuseFailedItems(list: unknown): void {
  const failed = (Array.isArray(list) ? (list as Raw[]) : []).find((item) => item.fail_error || item.fail_message)
  if (failed) {
    const code = String(failed.fail_error || "item_refused")
    throw new ShopeeApiError(code, `Shopee API item: ${code} - ${String(failed.fail_message || code)}`)
  }
}

/** Add-on deals: "buy this, add that for less" or "get that free". Reads and writes, unlike the insights client. */
export function createExtrasClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth) {
  async function call(method: "GET" | "POST", name: string, options: { params?: Record<string, string | number>; body?: unknown }): Promise<Raw> {
    if (!EXTRAS_PATHS.has(name)) throw new Error(`Shopee endpoint not allowed: ${name}`)
    const json = await shopee.request(method, `/api/v2/add_on_deal/${name}`, auth, options)
    return (json.response ?? {}) as Raw
  }
  const post = (name: string, body: Raw) => call("POST", name, { body })
  const get = (name: string, params: Record<string, string | number>) => call("GET", name, { params })

  async function readMainItemIds(dealId: number): Promise<number[]> {
    const answer = await get("get_add_on_deal_main_item", { add_on_deal_id: dealId })
    return rows(answer.main_item_list === null ? [] : answer.main_item_list, "main products")
      .filter((item) => item.status === ENABLED)
      .map((item) => Number(item.item_id))
  }

  async function readExtras(dealId: number): Promise<DealExtra[]> {
    const answer = await get("get_add_on_deal_sub_item", { add_on_deal_id: dealId })
    // Shopee also lists the options that were not picked, switched off.
    return rows(answer.sub_item_list === null ? [] : answer.sub_item_list, "extras")
      .filter((item) => item.status === ENABLED)
      .map((item) => ({
        itemId: Number(item.item_id),
        modelId: Number(item.model_id ?? 0),
        price: Number((item.price as Raw | undefined)?.promo_input_price),
        limit: Number(item.sub_item_limit),
      }))
  }

  return {
    async createDeal(deal: { name: string; start: Date; end: Date; perOrder: number; minSpend: number | null }): Promise<number> {
      const answer = await post("add_add_on_deal", {
        add_on_deal_name: deal.name,
        start_time: seconds(deal.start),
        end_time: seconds(deal.end),
        ...(deal.minSpend === null
          ? { promotion_type: DISCOUNT_DEAL }
          : { promotion_type: GIFT_DEAL, purchase_min_spend: deal.minSpend, per_gift_num: deal.perOrder }),
        promotion_purchase_limit: deal.perOrder,
      })
      const dealId = Number(answer.add_on_deal_id)
      if (!Number.isSafeInteger(dealId) || dealId <= 0) {
        throw new ShopeeApiError("http_malformed", "Shopee made a deal without saying which")
      }
      return dealId
    },

    async addMainItems(dealId: number, itemIds: number[]): Promise<void> {
      const answer = await post("add_add_on_deal_main_item", {
        add_on_deal_id: dealId,
        main_item_list: itemIds.map((item_id) => ({ item_id, status: ENABLED })),
      })
      refuseFailedItems(answer.main_item_list)
    },

    async addExtras(dealId: number, extras: DealExtra[]): Promise<void> {
      const answer = await post("add_add_on_deal_sub_item", {
        add_on_deal_id: dealId,
        sub_item_list: extras.map(({ itemId, modelId, price, limit }) => ({
          item_id: itemId,
          ...(modelId === 0 ? {} : { model_id: modelId }),
          status: ENABLED,
          // A gift has no price at all.
          ...(price === 0 ? {} : { sub_item_input_price: price }),
          sub_item_limit: limit,
        })),
      })
      refuseFailedItems(answer.sub_item_list)
    },

    async readDeal(dealId: number): Promise<DealRead> {
      const deal = await get("get_add_on_deal", { add_on_deal_id: dealId })
      const isGift = deal.promotion_type === GIFT_DEAL
      return {
        name: String(deal.add_on_deal_name ?? ""),
        start: date(deal.start_time),
        end: date(deal.end_time),
        kind: isGift ? "gift" : deal.promotion_type === DISCOUNT_DEAL ? "extra" : "other",
        perOrder: isGift ? Math.max(Number(deal.per_gift_num), Number(deal.promotion_purchase_limit)) : Number(deal.promotion_purchase_limit),
        minSpend: isGift ? Number(deal.purchase_min_spend) : null,
        mainItemIds: await readMainItemIds(dealId),
        extras: await readExtras(dealId),
      }
    },

    /** Scheduled and running deals of any kind, gifts included, wherever they were made. */
    async listOpenDeals(): Promise<OpenDeal[]> {
      const deals = new Map<number, OpenDeal>()
      for (const status of ["upcoming", "ongoing"]) {
        for (let page = 1; ; page++) {
          const answer = await get("get_add_on_deal_list", { promotion_status: status, page_no: page, page_size: PAGE_SIZE })
          const none = answer.add_on_deal_list == null && answer.more === false
          for (const raw of none ? [] : rows(answer.add_on_deal_list, "deals")) {
            const dealId = Number(raw.add_on_deal_id)
            deals.set(dealId, { dealId, name: String(raw.add_on_deal_name ?? ""), start: date(raw.start_time), end: date(raw.end_time) })
          }
          if (!answer.more) break
        }
      }
      return [...deals.values()]
    },

    /** Every listing in a deal, on either side. */
    async dealItemIds(dealId: number): Promise<number[]> {
      const extras = await readExtras(dealId)
      return [...new Set([...(await readMainItemIds(dealId)), ...extras.map((extra) => extra.itemId)])]
    },

    async endDeal(dealId: number): Promise<void> {
      await post("end_add_on_deal", { add_on_deal_id: dealId })
    },

    /** Only works before the deal starts. */
    async deleteDeal(dealId: number): Promise<void> {
      await post("delete_add_on_deal", { add_on_deal_id: dealId })
    },
  }
}

export type ExtrasClient = ReturnType<typeof createExtrasClient>
