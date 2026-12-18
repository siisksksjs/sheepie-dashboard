import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { SINGLE_OPTIONS, type FlashItem } from "./flash-sales"
import { loadFlashSales } from "./flash-sales-query"
import type { OfferModel } from "./offers"
import { fakeSupabase } from "./test-helpers"

const NOW = new Date("2026-12-18T07:00:00Z")
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString()
const item = (modelId: number, extra: Partial<FlashItem> = {}): FlashItem => ({
  itemId: 1, modelId, label: `Option ${modelId}`, basePrice: 88_000, flashPrice: 87_900, stock: 1, result: "on", reason: null, left: null, ...extra,
})
const session = (timeslotId: number, start: number, length: number, extra: Record<string, unknown> = {}) => ({
  timeslot_id: timeslotId, flash_sale_id: 900 + timeslotId, start_at: at(start), end_at: at(start + length), state: "booked",
  items: [item(SINGLE_OPTIONS[0])], clicks: null, reminders: null, message: null, ...extra,
})
const model = (modelId: number, name: string, price: number) => ({ modelId, name, price }) as OfferModel

function load(tables: Record<string, Record<string, unknown>[]> = {}) {
  const supabase = fakeSupabase({ shopee_flash_settings: [], shopee_flash_sales: [], shopee_flash_runs: [], ...tables })
  const models = [model(SINGLE_OPTIONS[0], "CalmiCloud Earplug", 88_000), model(SINGLE_OPTIONS[3], "CerviCloud Pillow", 838_000)]
  return loadFlashSales(supabase as unknown as SupabaseClient, NOW, models)
}

describe("loadFlashSales", () => {
  it("starts switched off with the four single options, before anything is saved", async () => {
    const flash = await load()
    expect(flash.settings.enabled).toBe(false)
    expect(flash.options).toEqual([
      { modelId: SINGLE_OPTIONS[0], label: "CalmiCloud Earplug", price: 88_000, chosen: true },
      { modelId: SINGLE_OPTIONS[1], label: `Option ${SINGLE_OPTIONS[1]}`, price: null, chosen: true },
      { modelId: SINGLE_OPTIONS[2], label: `Option ${SINGLE_OPTIONS[2]}`, price: null, chosen: true },
      { modelId: SINGLE_OPTIONS[3], label: "CerviCloud Pillow", price: 838_000, chosen: true },
    ])
    expect(flash).toMatchObject({ upcoming: [], results: { slots: 0, clicks: 0, reminders: 0, sold: 0 }, lastRun: null, failedInARow: 0 })
  })

  it("lists the slots that run or are coming, in order, without removed ones", async () => {
    const flash = await load({
      shopee_flash_sales: [
        session(3, 10, 6),
        session(1, -2, 6),
        session(2, 4, 6, { state: "failed", items: [], message: "No option could go in." }),
        session(4, 16, 6, { state: "removed" }),
        session(5, -30, 6),
      ],
    })
    expect(flash.upcoming.map((s) => [s.timeslotId, s.state, s.running])).toEqual([
      [1, "booked", true],
      [2, "failed", false],
      [3, "booked", false],
    ])
    expect(flash.upcoming[1].message).toBe("No option could go in.")
  })

  it("adds up the last 14 days: slots, clicks, reminders and pieces sold", async () => {
    const flash = await load({
      shopee_flash_sales: [
        session(1, -30, 6, { clicks: 3, reminders: 2, items: [item(1, { left: 0 }), item(2, { left: 1 }), item(3, { result: "refused" })] }),
        session(2, -20, 6, { clicks: 1, reminders: 0, items: [item(1, { left: 0 })] }),
        session(3, -400, 6, { clicks: 50, items: [item(1, { left: 0 })] }),
        session(4, -10, 6, { state: "failed", items: [] }),
      ],
    })
    expect(flash.results).toEqual({ slots: 2, clicks: 4, reminders: 2, sold: 2 })
  })

  it("tells how the last run went", async () => {
    const flash = await load({
      shopee_flash_settings: [{ enabled: true, model_ids: [SINGLE_OPTIONS[0]], off_amount: 100, stock: 1 }],
      shopee_flash_runs: [
        { id: 1, started_at: at(-2), finished_at: at(-2), status: "ok", message: null },
        { id: 2, started_at: at(-1), finished_at: at(-1), status: "failed", message: "Shopee is not connected right now." },
      ],
    })
    expect(flash.settings).toMatchObject({ enabled: true, modelIds: [SINGLE_OPTIONS[0]] })
    expect(flash.options.map((o) => o.chosen)).toEqual([true, false, false, false])
    expect(flash.lastRun).toEqual({ status: "failed", at: at(-1), message: "Shopee is not connected right now." })
    expect(flash.failedInARow).toBe(1)
  })
})
