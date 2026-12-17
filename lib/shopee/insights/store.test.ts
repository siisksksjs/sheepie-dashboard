import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { createInsightsStore } from "./store"

const READ_AT = new Date("2026-12-15T22:31:00Z")

/** Records saves and clean-ups in order; `failing` breaks the save of one table. */
function recorder(failing?: string) {
  const log: unknown[] = []
  const supabase = {
    from: (table: string) => ({
      upsert: async (rows: unknown[], options: unknown) => {
        log.push(["save", table, rows, options])
        return { error: table === failing ? { message: "down" } : null }
      },
      delete: () => ({
        lt: async (column: string, value: string) => {
          log.push(["drop older", table, column, value])
          return { error: null }
        },
      }),
    }),
  }
  return { log, store: createInsightsStore(supabase as unknown as SupabaseClient) }
}

const price = { itemId: 10, modelId: 1, originalPrice: 289_000, currentPrice: 218_000, stock: 46 }
const discount = {
  discountId: 5, name: "promo", startAt: new Date("2026-12-01T00:00:00Z"), endAt: new Date("2026-12-20T00:00:00Z"),
  prices: [{ itemId: 10, modelId: 1, price: 218_000 }],
}

describe("offer windows", () => {
  it("ends when the offer was stopped or was over, whichever came first", async () => {
    const row = { id: "a", deal_id: "77", start_at: "2026-12-10T00:00:00Z", end_at: "2026-12-20T00:00:00Z", stopped_at: null as string | null, main_items: [{ itemId: 10 }] }
    const data = [row, { ...row, id: "b", stopped_at: "2026-12-12T00:00:00Z" }, { ...row, id: "c", stopped_at: "2026-12-25T00:00:00Z" }]
    const supabase = { from: () => ({ select: () => ({ not: () => ({ order: async () => ({ data, error: null }) }) }) }) }
    const windows = await createInsightsStore(supabase as unknown as SupabaseClient).offerWindows()
    expect(windows.map(({ id, until }) => [id, until.toISOString().slice(0, 10)])).toEqual([["a", "2026-12-20"], ["b", "2026-12-12"], ["c", "2026-12-20"]])
    expect(windows[0]).toMatchObject({ dealId: 77, mainItemIds: [10] })
  })
})

describe("vouchers to count", () => {
  it("leaves out one that was stopped before it started, because Shopee deleted it", async () => {
    const row = { id: "a", voucher_id: "5", start_at: "2026-12-10T00:00:00Z", stopped_at: null as string | null }
    const data = [row, { ...row, id: "b", stopped_at: "2026-12-09T00:00:00Z" }, { ...row, id: "c", stopped_at: "2026-12-11T00:00:00Z" }]
    const asked: string[][] = []
    const query = {
      select: () => query, not: () => query, order: async () => ({ data, error: null }),
      gte: (...args: string[]) => (asked.push(["gte", ...args]), query), lte: (...args: string[]) => (asked.push(["lte", ...args]), query),
    }
    const supabase = { from: () => query } as unknown as SupabaseClient
    expect(await createInsightsStore(supabase).vouchersBetween(new Date("2026-12-01T00:00:00Z"), READ_AT)).toEqual([{ id: "a", voucherId: 5 }, { id: "c", voucherId: 5 }])
    expect(asked).toEqual([["gte", "end_at", "2026-12-01T00:00:00.000Z"], ["lte", "start_at", READ_AT.toISOString()]])
  })
})

describe("the latest reading of prices and discounts", () => {
  const read_at = "2026-12-15T22:31:00.000Z"

  it("replaces the prices, dropping older ones after the new ones are saved", async () => {
    const { log, store } = recorder()
    await store.saveModelPrices(READ_AT, [price])
    expect(log).toEqual([
      ["save", "shopee_model_prices", [{ item_id: 10, model_id: 1, original_price: 289_000, current_price: 218_000, stock: 46, read_at }], { onConflict: "item_id,model_id" }],
      ["drop older", "shopee_model_prices", "read_at", read_at],
    ])
  })

  it("replaces the discounts, also when there are none left", async () => {
    const { log, store } = recorder()
    await store.saveDiscounts(READ_AT, [discount])
    expect(log).toEqual([
      [
        "save", "shopee_discounts",
        [{ discount_id: 5, name: "promo", start_at: "2026-12-01T00:00:00.000Z", end_at: "2026-12-20T00:00:00.000Z", prices: discount.prices, read_at }],
        { onConflict: "discount_id" },
      ],
      ["drop older", "shopee_discounts", "read_at", read_at],
    ])
    log.length = 0
    await store.saveDiscounts(READ_AT, [])
    expect(log).toEqual([["drop older", "shopee_discounts", "read_at", read_at]])
  })

  it("drops nothing when a save fails", async () => {
    const { log, store } = recorder("shopee_discounts")
    await expect(store.saveDiscounts(READ_AT, [discount])).rejects.toThrow("down")
    expect(log).toHaveLength(1)
  })
})
