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

describe("saveOffers", () => {
  it("keeps only the latest reading, dropping the rest after everything is saved", async () => {
    const { log, store } = recorder()
    await store.saveOffers(READ_AT, [price], [discount])
    const read_at = "2026-12-15T22:31:00.000Z"
    expect(log).toEqual([
      ["save", "shopee_model_prices", [{ item_id: 10, model_id: 1, original_price: 289_000, current_price: 218_000, stock: 46, read_at }], { onConflict: "item_id,model_id" }],
      [
        "save", "shopee_discounts",
        [{ discount_id: 5, name: "promo", start_at: "2026-12-01T00:00:00.000Z", end_at: "2026-12-20T00:00:00.000Z", prices: discount.prices, read_at }],
        { onConflict: "discount_id" },
      ],
      ["drop older", "shopee_model_prices", "read_at", read_at],
      ["drop older", "shopee_discounts", "read_at", read_at],
    ])
  })

  it("drops nothing when a save fails", async () => {
    const { log, store } = recorder("shopee_discounts")
    await expect(store.saveOffers(READ_AT, [price], [discount])).rejects.toThrow("down")
    expect(log.filter((entry) => (entry as string[])[0] === "drop older")).toEqual([])
  })
})
