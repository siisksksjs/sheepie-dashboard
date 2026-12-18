import type { Tier } from "@/lib/grow/vouchers"
import { ShopeeApiError, type ShopeeAuth } from "../client"
import { refuseFailedItems } from "../problems"
import type { OpenOnShopee } from "../send"

/** The only Shopee endpoints the bundle code may call. */
export const BUNDLE_PATHS: ReadonlySet<string> = new Set([
  "add_bundle_deal",
  "add_bundle_deal_item",
  "get_bundle_deal",
  "get_bundle_deal_item",
  "get_bundle_deal_list",
  "end_bundle_deal",
  "delete_bundle_deal",
])

const PERCENT_OFF = 2
const ENABLED = 1
const UPCOMING = 2
const ONGOING = 3
const PAGE_SIZE = 100

export type BundleTerms = {
  name: string
  start: Date
  end: Date
  itemIds: number[]
  tiers: Tier[]
  /** How many times one buyer gets a discount. */
  maxSets: number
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

function tiersOf(rule: Raw): Tier[] {
  // Documented as one object, sent as a list.
  // An empty object or a zero-filled tier means no further step.
  const more = rule.additional_tiers ?? []
  const later = ((Array.isArray(more) ? more : [more]) as Raw[]).filter((tier) => Number(tier.min_amount) > 0)
  return [rule, ...later].map((tier) => ({
    pieces: Number(tier.min_amount),
    // Not a number for another kind of discount, so it never matches what was approved.
    percent: rule.rule_type === PERCENT_OFF ? Number(tier.discount_percentage) : NaN,
  }))
}

export function createBundleClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth) {
  async function call(method: "GET" | "POST", name: string, options: { params?: Record<string, string | number>; body?: unknown }): Promise<Raw> {
    if (!BUNDLE_PATHS.has(name)) throw new Error(`Shopee endpoint not allowed: ${name}`)
    const json = await shopee.request(method, `/api/v2/bundle_deal/${name}`, auth, options)
    return (json.response ?? {}) as Raw
  }

  return {
    /** Makes a bundle without products. It does nothing until they are added. */
    async create({ name, start, end, tiers: [first, ...more], maxSets }: BundleTerms): Promise<number> {
      const answer = await call("POST", "add_bundle_deal", {
        body: {
          name,
          start_time: seconds(start),
          end_time: seconds(end),
          rule_type: PERCENT_OFF,
          min_amount: first.pieces,
          discount_percentage: first.percent,
          purchase_limit: maxSets,
          ...(more.length === 0
            ? {}
            : { additional_tiers: more.map(({ pieces, percent }) => ({ min_amount: pieces, discount_percentage: percent })) }),
        },
      })
      const bundleId = Number(answer.bundle_deal_id)
      if (!Number.isSafeInteger(bundleId) || bundleId <= 0) {
        throw new ShopeeApiError("http_malformed", "Shopee made a bundle without saying which")
      }
      return bundleId
    },

    async addItems(bundleId: number, itemIds: number[]): Promise<void> {
      const answer = await call("POST", "add_bundle_deal_item", {
        body: { bundle_deal_id: bundleId, item_list: itemIds.map((item_id) => ({ item_id, status: ENABLED })) },
      })
      refuseFailedItems(answer.failed_list)
    },

    async read(bundleId: number): Promise<BundleTerms> {
      const params = { bundle_deal_id: bundleId }
      const raw = await call("GET", "get_bundle_deal", { params })
      const { item_list: items } = await call("GET", "get_bundle_deal_item", { params })
      if (!Array.isArray(items)) throw new ShopeeApiError("http_malformed", "Shopee sent a bundle without its products")
      return {
        name: String(raw.name ?? ""),
        start: date(raw.start_time),
        end: date(raw.end_time),
        itemIds: (items as Raw[]).filter((item) => Number(item.status) === ENABLED).map((item) => Number(item.item_id)),
        tiers: tiersOf((raw.bundle_deal_rule ?? {}) as Raw),
        maxSets: Number(raw.purchase_limit),
      }
    },

    /** Scheduled and running bundles, wherever they were made. */
    async listOpen(): Promise<OpenOnShopee[]> {
      const bundles = new Map<number, OpenOnShopee>()
      for (const status of [UPCOMING, ONGOING]) {
        for (let page = 1; ; page++) {
          const answer = await call("GET", "get_bundle_deal_list", { params: { time_status: status, page_no: page, page_size: PAGE_SIZE } })
          const list = answer.bundle_deal_list == null && answer.more === false ? [] : answer.bundle_deal_list
          if (!Array.isArray(list)) throw new ShopeeApiError("http_malformed", "Shopee sent an answer without its bundles")
          for (const raw of list as Raw[]) {
            const id = Number(raw.bundle_deal_id)
            bundles.set(id, { id, name: String(raw.name ?? ""), start: date(raw.start_time) })
          }
          if (!answer.more) break
        }
      }
      return [...bundles.values()]
    },

    /** Only works while it runs. */
    async end(bundleId: number): Promise<void> {
      await call("POST", "end_bundle_deal", { body: { bundle_deal_id: bundleId } })
    },

    /** Only works before it starts. */
    async remove(bundleId: number): Promise<void> {
      await call("POST", "delete_bundle_deal", { body: { bundle_deal_id: bundleId } })
    },
  }
}

export type BundleClient = ReturnType<typeof createBundleClient>
