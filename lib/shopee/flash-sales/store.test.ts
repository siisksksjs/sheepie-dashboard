import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { DEFAULT_FLASH, type FlashItem } from "@/lib/grow/flash-sales"
import { createFlashStore } from "./store"

type Call = unknown[]

/** Records every write and answers reads from `data`. */
function setup(data: Record<string, unknown[]> = {}, error: { message: string } | null = null) {
  const sent: Call[] = []
  const query = (table: string) => {
    const filters: Call[] = []
    const chain = {
      select: () => chain,
      eq: (...args: unknown[]) => (filters.push(["eq", ...args]), chain),
      gte: (...args: unknown[]) => (filters.push(["gte", ...args]), chain),
      not: (...args: unknown[]) => (filters.push(["not", ...args]), chain),
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: data[table]?.[0] ?? null, error }),
      single: async () => ({ data: data[table]?.[0] ?? null, error }),
      then: (done: (value: unknown) => unknown) => {
        if (filters.length > 0) sent.push(["filter", table, ...filters])
        return Promise.resolve({ data: data[table] ?? [], error }).then(done)
      },
    }
    return chain
  }
  const supabase = {
    from: (table: string) => ({
      ...query(table),
      upsert: async (values: unknown, options: unknown) => (sent.push(["upsert", table, values, options]), { error }),
      insert: (values: unknown) => (sent.push(["insert", table, values]), query(table)),
      update: (values: unknown) => ({ eq: async (column: string, value: unknown) => (sent.push(["update", table, values, column, value]), { error }) }),
    }),
  }
  return { sent, store: createFlashStore(supabase as unknown as SupabaseClient) }
}

const NOW = new Date("2026-12-18T07:00:00Z")
const item: FlashItem = {
  itemId: 40426532493, modelId: 307549315765, label: "Earplug", basePrice: 88_000, flashPrice: 87_900, stock: 1, result: "on", reason: null, left: null,
}

describe("flash sale store", () => {
  it("starts from the defaults before anything is saved", async () => {
    expect(await setup().store.settings()).toEqual(DEFAULT_FLASH)
  })

  it("reads the saved settings", async () => {
    const { store } = setup({ shopee_flash_settings: [{ enabled: true, model_ids: ["307549315765"], off_amount: 100, stock: 1 }] })
    expect(await store.settings()).toEqual({ enabled: true, modelIds: [307549315765], offAmount: 100, stock: 1 })
  })

  it("saves the settings in their one row, with who changed them", async () => {
    const { sent, store } = setup()
    await store.saveSettings({ ...DEFAULT_FLASH, enabled: true }, "tim", NOW)
    expect(sent).toEqual([
      [
        "upsert",
        "shopee_flash_settings",
        { id: true, enabled: true, model_ids: DEFAULT_FLASH.modelIds, off_amount: 100, stock: 1, updated_at: NOW.toISOString(), updated_by: "tim" },
        { onConflict: "id" },
      ],
    ])
  })

  it("notes a slot before Shopee is asked", async () => {
    const { sent, store } = setup()
    await store.noteBooking({ timeslotId: 7, start: NOW, end: new Date("2026-12-18T11:00:00Z") }, NOW)
    expect(sent).toEqual([
      [
        "upsert",
        "shopee_flash_sales",
        {
          timeslot_id: 7, flash_sale_id: null, start_at: NOW.toISOString(), end_at: "2026-12-18T11:00:00.000Z", state: "booking",
          items: [], clicks: null, reminders: null, message: null, updated_at: NOW.toISOString(),
        },
        { onConflict: "timeslot_id" },
      ],
    ])
  })

  it("reads sessions back as they were saved", async () => {
    const { sent, store } = setup({
      shopee_flash_sales: [
        { timeslot_id: "7", flash_sale_id: "900", start_at: "2026-12-18T07:00:00+00:00", end_at: "2026-12-18T11:00:00+00:00", state: "booked", items: [item], clicks: 3, reminders: 1, message: null },
      ],
    })
    expect(await store.sessions(NOW)).toEqual([
      { timeslotId: 7, flashSaleId: 900, start: NOW, end: new Date("2026-12-18T11:00:00Z"), state: "booked", items: [item], clicks: 3, reminders: 1, message: null },
    ])
    expect(sent).toEqual([["filter", "shopee_flash_sales", ["gte", "end_at", NOW.toISOString()]]])
  })

  it("changes only what is given", async () => {
    const { sent, store } = setup()
    await store.update(7, { flashSaleId: 900, state: "booked", items: [item] }, NOW)
    await store.update(7, { clicks: 3, reminders: 1 }, NOW)
    expect(sent).toEqual([
      ["update", "shopee_flash_sales", { flash_sale_id: 900, state: "booked", items: [item], updated_at: NOW.toISOString() }, "timeslot_id", 7],
      ["update", "shopee_flash_sales", { clicks: 3, reminders: 1, updated_at: NOW.toISOString() }, "timeslot_id", 7],
    ])
  })

  it("records each run", async () => {
    const { sent, store } = setup({ shopee_flash_runs: [{ id: 12 }] })
    expect(await store.runStarted(NOW)).toBe(12)
    await store.runFinished(12, "failed", "Shopee is not connected right now.", NOW)
    expect(sent).toEqual([
      ["insert", "shopee_flash_runs", { started_at: NOW.toISOString() }],
      ["update", "shopee_flash_runs", { status: "failed", message: "Shopee is not connected right now.", finished_at: NOW.toISOString() }, "id", 12],
    ])
  })

  it("counts the failed runs since the last good one", async () => {
    const runs = (...statuses: string[]) => setup({ shopee_flash_runs: statuses.map((status) => ({ status })) }).store.failedRunsInARow()
    expect(await runs("failed", "failed", "failed", "ok", "failed")).toBe(3)
    expect(await runs("ok", "failed")).toBe(0)
    expect(await runs("failed", "off", "failed")).toBe(1)
    expect(await runs()).toBe(0)
  })

  it("fails loudly when the database does", async () => {
    await expect(setup({}, { message: "down" }).store.sessions(NOW)).rejects.toThrow("Flash sale store sessions failed: down")
  })
})
