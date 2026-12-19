import type { Boosted } from "@/lib/grow/boost"
import type { ShopeeAuth } from "../client"
import { explain, isRefusal } from "../problems"

/** The only Shopee endpoints the boost code may call. Nothing about prices, stock or listings. */
export const BOOST_PATHS: ReadonlySet<string> = new Set(["boost_item", "get_boosted_list"])

export const NOT_CONFIRMED = "Shopee did not confirm the boost."
/** Shopee answers with an error, not a list, when no listing could be boosted. */
const ALL_FAILED = /boost_item_all_failed/

type Raw = Record<string, unknown>
type ShopeeRequest = (
  method: "GET" | "POST",
  path: string,
  auth: ShopeeAuth,
  options?: { params?: Record<string, string | number>; body?: unknown }
) => Promise<Raw>

const rows = (value: unknown): Raw[] => (Array.isArray(value) ? (value as Raw[]) : [])

/** Shopee's reason for each listing it would not boost. */
function reasonsOf(failureList: unknown): Map<number, string> {
  return new Map(rows(failureList).map((item) => [Number(item.item_id), String(item.failed_reason || "Shopee refused it.")]))
}

export type BoostAnswer = { boosted: number[]; refused: { itemId: number; reason: string }[] }

export function createBoostClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth) {
  async function call(method: "GET" | "POST", name: string, options: { body?: unknown }): Promise<Raw> {
    if (!BOOST_PATHS.has(name)) throw new Error(`Shopee endpoint not allowed: ${name}`)
    const json = await shopee.request(method, `/api/v2/product/${name}`, auth, options)
    return (json.response ?? {}) as Raw
  }

  return {
    async boosted(): Promise<Boosted[]> {
      const answer = await call("GET", "get_boosted_list", {})
      return rows(answer.item_list).map((item) => ({ itemId: Number(item.item_id), coolDownSeconds: Number(item.cool_down_second) }))
    },

    /** Boosts 1 to 5 listings in one call. */
    async boost(itemIds: number[]): Promise<BoostAnswer> {
      if (itemIds.length === 0) return { boosted: [], refused: [] }
      let answer: Raw
      try {
        answer = await call("POST", "boost_item", { body: { item_id_list: itemIds } })
      } catch (error) {
        if (isRefusal(error) && ALL_FAILED.test(error.code)) {
          const reasons = reasonsOf((error.response as Raw | undefined)?.failure_list)
          return { boosted: [], refused: itemIds.map((itemId) => ({ itemId, reason: reasons.get(itemId) ?? explain(error) })) }
        }
        throw error
      }
      const done = new Set(rows((answer.success_list as Raw | undefined)?.item_id_list).map(Number))
      const failed = reasonsOf(answer.failure_list)
      return {
        boosted: itemIds.filter((itemId) => done.has(itemId)),
        refused: itemIds.filter((itemId) => !done.has(itemId)).map((itemId) => ({ itemId, reason: failed.get(itemId) ?? NOT_CONFIRMED })),
      }
    },
  }
}

export type BoostClient = ReturnType<typeof createBoostClient>
