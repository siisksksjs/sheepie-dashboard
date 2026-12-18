import type { FlashItem, Slot } from "@/lib/grow/flash-sales"
import { ShopeeApiError, type ShopeeAuth } from "../client"

/** The only Shopee endpoints the flash sale code may call: the shop's own flash sales, nothing else. */
export const FLASH_PATHS: ReadonlySet<string> = new Set([
  "get_time_slot_id",
  "get_item_criteria",
  "create_shop_flash_sale",
  "add_shop_flash_sale_items",
  "get_shop_flash_sale_items",
  "get_shop_flash_sale_list",
  "delete_shop_flash_sale",
  "update_shop_flash_sale",
  "update_shop_flash_sale_items",
])

const ON = 1
const DISABLED_SESSION = 2
const OFF = 0
const PAGE_SIZE = 100
/** One buyer gets one piece at the flash price. */
const PURCHASE_LIMIT = 1

type Raw = Record<string, unknown>
type ShopeeRequest = (
  method: "GET" | "POST",
  path: string,
  auth: ShopeeAuth,
  options?: { params?: Record<string, string | number>; body?: unknown }
) => Promise<Raw>

export type FlashOnShopee = { modelId: number; price: number; stock: number; on: boolean; reason: string | null }
export type SessionOnShopee = {
  flashSaleId: number
  timeslotId: number
  start: Date
  end: Date
  /** 0 deleted, 1 on, 2 off, 3 refused by Shopee. */
  status: number
  /** 1 upcoming, 2 running, 3 over. */
  type: number
  clicks: number
  reminders: number
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000)
const date = (value: unknown) => new Date(Number(value) * 1000)
const rows = (value: unknown): Raw[] => (Array.isArray(value) ? (value as Raw[]) : [])

function reasonOf(raw: Raw): string | null {
  const conditions = raw.unqualified_conditions
  const condition = (Array.isArray(conditions) ? conditions[0] : conditions) as Raw | undefined
  return String(raw.err_msg || raw.reject_reason || condition?.unqualified_msg || "") || null
}

/** One entry per listing, as Shopee wants options of the same listing together. */
function byListing<T>(items: FlashItem[], model: (item: FlashItem) => T): { item_id: number; models: T[] }[] {
  const listings = new Map<number, T[]>()
  for (const item of items) listings.set(item.itemId, [...(listings.get(item.itemId) ?? []), model(item)])
  return [...listings].map(([item_id, models]) => ({ item_id, models }))
}

export function createFlashClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth) {
  async function call(method: "GET" | "POST", name: string, options: { params?: Record<string, string | number>; body?: unknown }): Promise<unknown> {
    if (!FLASH_PATHS.has(name)) throw new Error(`Shopee endpoint not allowed: ${name}`)
    const json = await shopee.request(method, `/api/v2/shop_flash_sale/${name}`, auth, options)
    return json.response
  }
  const callObject = async (...args: Parameters<typeof call>) => ((await call(...args)) ?? {}) as Raw

  return {
    async slots(from: Date, to: Date): Promise<Slot[]> {
      const answer = await call("GET", "get_time_slot_id", { params: { start_time: seconds(from), end_time: seconds(to) } })
      return rows(answer).map((slot) => ({ timeslotId: Number(slot.timeslot_id), start: date(slot.start_time), end: date(slot.end_time) }))
    },

    /** The largest minimum discount over the criteria for the shop's categories, in percent. */
    async minDiscountPercent(): Promise<number> {
      const answer = await callObject("GET", "get_item_criteria", {})
      const used = new Set(rows(answer.pair_ids).filter((pair) => rows(pair.category_list).length > 0).map((pair) => Number(pair.criteria_id)))
      const minimums = rows(answer.criteria)
        .filter((criteria) => used.has(Number(criteria.criteria_id)))
        .map((criteria) => Number(criteria.min_discount))
      return Math.max(0, ...minimums.filter((value) => Number.isFinite(value)))
    },

    async create(timeslotId: number): Promise<number> {
      const answer = await callObject("POST", "create_shop_flash_sale", { body: { timeslot_id: timeslotId } })
      const id = Number(answer.flash_sale_id)
      if (!Number.isSafeInteger(id) || id <= 0) throw new ShopeeApiError("http_malformed", "Shopee made a flash sale without saying which")
      return id
    },

    /** Adds the options that are on. Returns those Shopee refused, with its reason. */
    async add(flashSaleId: number, items: FlashItem[]): Promise<{ modelId: number; reason: string }[]> {
      const on = items.filter((item) => item.result === "on")
      if (on.length === 0) return []
      const answer = await callObject("POST", "add_shop_flash_sale_items", {
        body: {
          flash_sale_id: flashSaleId,
          items: byListing(on, (item) => ({ model_id: item.modelId, input_promo_price: item.flashPrice, stock: item.stock })).map((listing) => ({
            item_id: listing.item_id,
            purchase_limit: PURCHASE_LIMIT,
            models: listing.models,
          })),
        },
      })
      return rows(answer.failed_items).map((failed) => ({ modelId: Number(failed.model_id), reason: reasonOf(failed) ?? "Shopee refused it." }))
    },

    async read(flashSaleId: number): Promise<FlashOnShopee[]> {
      const models: FlashOnShopee[] = []
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const answer = await callObject("GET", "get_shop_flash_sale_items", { params: { flash_sale_id: flashSaleId, offset, limit: PAGE_SIZE } })
        const page = rows(answer.models)
        for (const model of page) {
          const on = Number(model.status) === ON
          models.push({
            modelId: Number(model.model_id),
            price: Number(model.input_promotion_price),
            stock: Number(model.campaign_stock),
            on,
            reason: on ? null : reasonOf(model),
          })
        }
        if (page.length < PAGE_SIZE) return models
      }
    },

    /** Every session that starts between the two times, wherever it was made. */
    async list(from: Date, to: Date): Promise<SessionOnShopee[]> {
      const sessions: SessionOnShopee[] = []
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const answer = await callObject("GET", "get_shop_flash_sale_list", {
          params: { type: 0, start_time: seconds(from), end_time: seconds(to), offset, limit: PAGE_SIZE },
        })
        const page = rows(answer.flash_sale_list)
        for (const session of page) {
          sessions.push({
            flashSaleId: Number(session.flash_sale_id),
            timeslotId: Number(session.timeslot_id),
            start: date(session.start_time),
            end: date(session.end_time),
            status: Number(session.status),
            type: Number(session.type),
            clicks: Number(session.click_count ?? 0),
            reminders: Number(session.remindme_count ?? 0),
          })
        }
        if (page.length < PAGE_SIZE) return sessions
      }
    },

    /** Only works before it starts. */
    async remove(flashSaleId: number): Promise<void> {
      await call("POST", "delete_shop_flash_sale", { body: { flash_sale_id: flashSaleId } })
    },

    /** Switches off a whole session, with every option in it. */
    async switchOff(flashSaleId: number): Promise<void> {
      await call("POST", "update_shop_flash_sale", { body: { flash_sale_id: flashSaleId, status: DISABLED_SESSION } })
    },

    async switchOffItems(flashSaleId: number, items: Pick<FlashItem, "itemId" | "modelId">[]): Promise<void> {
      const answer = await callObject("POST", "update_shop_flash_sale_items", {
        body: { flash_sale_id: flashSaleId, items: byListing(items as FlashItem[], (item) => ({ model_id: item.modelId, status: OFF })) },
      })
      const failed = rows(answer.failed_items)[0]
      if (failed) throw new ShopeeApiError("item_refused", `Shopee API item: ${reasonOf(failed) ?? "refused"}`)
    },
  }
}

export type FlashClient = ReturnType<typeof createFlashClient>
