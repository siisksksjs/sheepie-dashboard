import type { Shown } from "@/lib/grow/vouchers"
import { ShopeeApiError, type ShopeeAuth } from "../client"

/** The only Shopee endpoints the voucher code may call. */
export const VOUCHER_PATHS: ReadonlySet<string> = new Set(["add_voucher", "get_voucher", "get_voucher_list", "end_voucher", "delete_voucher"])

const SHOP_VOUCHER = 1
const PRODUCT_VOUCHER = 2
const AMOUNT_OFF = 1
const PERCENT_OFF = 2
/** Where Shopee shows a voucher. An empty list hides it. */
const CHANNELS: Record<Shown, number[]> = { everyone: [1], live: [4], code: [] }
const PAGE_SIZE = 100

export type VoucherTerms = {
  name: string
  /** Shopee puts the shop's own letters in front. */
  code: string
  start: Date
  end: Date
  /** Null for the whole shop. */
  itemIds: number[] | null
  shown: Shown
  /** Null for a fixed amount. */
  percent: number | null
  /** Rupiah off, or the most that a percentage may take off. */
  amount: number
  minSpend: number
  quantity: number
}
export type VoucherRead = Omit<VoucherTerms, "shown"> & { shown: Shown | "other"; used: number }
export type OpenShopeeVoucher = { voucherId: number; name: string; start: Date }

type Raw = Record<string, unknown>
type ShopeeRequest = (
  method: "GET" | "POST",
  path: string,
  auth: ShopeeAuth,
  options?: { params?: Record<string, string | number>; body?: unknown }
) => Promise<Raw>

const seconds = (date: Date) => Math.floor(date.getTime() / 1000)
const date = (value: unknown) => new Date(Number(value) * 1000)

function shownIn(channels: unknown): VoucherRead["shown"] {
  const list = Array.isArray(channels) ? channels.map(Number) : []
  return (Object.keys(CHANNELS) as Shown[]).find((shown) => CHANNELS[shown].join() === list.join()) ?? "other"
}

export function createVoucherClient(shopee: { request: ShopeeRequest }, auth: ShopeeAuth) {
  async function call(method: "GET" | "POST", name: string, options: { params?: Record<string, string | number>; body?: unknown }): Promise<Raw> {
    if (!VOUCHER_PATHS.has(name)) throw new Error(`Shopee endpoint not allowed: ${name}`)
    const json = await shopee.request(method, `/api/v2/voucher/${name}`, auth, options)
    return (json.response ?? {}) as Raw
  }

  return {
    async create(terms: VoucherTerms): Promise<number> {
      const answer = await call("POST", "add_voucher", {
        body: {
          voucher_name: terms.name,
          voucher_code: terms.code,
          start_time: seconds(terms.start),
          end_time: seconds(terms.end),
          ...(terms.itemIds === null ? { voucher_type: SHOP_VOUCHER } : { voucher_type: PRODUCT_VOUCHER, item_id_list: terms.itemIds }),
          ...(terms.percent === null
            ? { reward_type: AMOUNT_OFF, discount_amount: terms.amount }
            : { reward_type: PERCENT_OFF, percentage: terms.percent, max_price: terms.amount }),
          min_basket_price: terms.minSpend,
          usage_quantity: terms.quantity,
          display_channel_list: CHANNELS[terms.shown],
        },
      })
      const voucherId = Number(answer.voucher_id)
      if (!Number.isSafeInteger(voucherId) || voucherId <= 0) {
        throw new ShopeeApiError("http_malformed", "Shopee made a voucher without saying which")
      }
      return voucherId
    },

    async read(voucherId: number): Promise<VoucherRead> {
      const raw = await call("GET", "get_voucher", { params: { voucher_id: voucherId } })
      const isPercent = raw.reward_type === PERCENT_OFF
      return {
        name: String(raw.voucher_name ?? ""),
        code: String(raw.voucher_code ?? ""),
        start: date(raw.start_time),
        end: date(raw.end_time),
        itemIds: raw.voucher_type === SHOP_VOUCHER ? null : (Array.isArray(raw.item_id_list) ? raw.item_id_list : []).map(Number),
        shown: shownIn(raw.display_channel_list),
        percent: isPercent ? Number(raw.percentage) : null,
        // Not a number for coins, so it never matches what was approved.
        amount: isPercent ? Number(raw.max_price) : raw.reward_type === AMOUNT_OFF ? Number(raw.discount_amount) : NaN,
        minSpend: Number(raw.min_basket_price),
        quantity: Number(raw.usage_quantity),
        used: Number(raw.current_usage),
      }
    },

    /** Scheduled and running vouchers, wherever they were made. */
    async listOpen(): Promise<OpenShopeeVoucher[]> {
      const vouchers = new Map<number, OpenShopeeVoucher>()
      for (const status of ["upcoming", "ongoing"]) {
        for (let page = 1; ; page++) {
          const answer = await call("GET", "get_voucher_list", { params: { status, page_no: page, page_size: PAGE_SIZE } })
          // Shopee sends null for an empty list.
          const list = answer.voucher_list == null && answer.more === false ? [] : answer.voucher_list
          if (!Array.isArray(list)) throw new ShopeeApiError("http_malformed", "Shopee sent an answer without its vouchers")
          for (const raw of list as Raw[]) {
            const voucherId = Number(raw.voucher_id)
            vouchers.set(voucherId, { voucherId, name: String(raw.voucher_name ?? ""), start: date(raw.start_time) })
          }
          if (!answer.more) break
        }
      }
      return [...vouchers.values()]
    },

    async end(voucherId: number): Promise<void> {
      await call("POST", "end_voucher", { body: { voucher_id: voucherId } })
    },

    /** Only works before the voucher starts. */
    async remove(voucherId: number): Promise<void> {
      await call("POST", "delete_voucher", { body: { voucher_id: voucherId } })
    },
  }
}

export type VoucherClient = ReturnType<typeof createVoucherClient>
