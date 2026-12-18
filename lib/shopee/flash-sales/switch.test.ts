import { describe, expect, it } from "vitest"

import { DEFAULT_FLASH, SINGLE_OPTIONS, type FlashSettings } from "@/lib/grow/flash-sales"
import { ShopeeApiError } from "../client"
import type { FlashClient } from "./client"
import type { FlashDeps } from "./run"
import type { FlashStore, SavedSession } from "./store"
import { switchFlashSales } from "./switch"

const NOW = new Date("2026-12-18T07:00:00Z")
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000)
const row = (timeslotId: number, flashSaleId: number | null, start: number, length: number, state: SavedSession["state"] = "booked"): SavedSession => ({
  timeslotId, flashSaleId, start: at(start), end: at(start + length), state, items: [], clicks: null, reminders: null, message: null,
})

function setup(rows: SavedSession[] = [], { connected = true, refuse = false } = {}) {
  const calls: string[] = []
  const saved: { settings: FlashSettings; who: string }[] = []
  const updates: [number, unknown][] = []
  const store = {
    settings: async () => ({ ...DEFAULT_FLASH, enabled: true }),
    saveSettings: async (settings: FlashSettings, who: string) => void saved.push({ settings, who }),
    sessions: async () => rows,
    update: async (timeslotId: number, change: unknown) => void updates.push([timeslotId, change]),
  } as unknown as FlashStore
  const flash = {
    remove: async (id: number) => {
      calls.push(`remove ${id}`)
      if (refuse) throw new ShopeeApiError("shop_flash_sale.not_editable", "Shopee API: not_editable - cannot delete now")
    },
    switchOff: async (id: number) => void calls.push(`switchOff ${id}`),
  } as unknown as FlashClient
  const deps: FlashDeps = {
    store,
    now: () => NOW,
    connect: async () => (connected ? { flash, prices: async () => [], discounts: async () => [] } : null),
    models: async () => [],
  }
  return { calls, saved, updates, toggle: (input: unknown) => switchFlashSales(input, "tim", deps) }
}

describe("the flash sale switch", () => {
  it("switches on with the chosen single options, and books nothing itself", async () => {
    const { calls, saved, toggle } = setup()
    expect(await toggle({ enabled: true, modelIds: SINGLE_OPTIONS })).toEqual({
      success: true,
      message: "Daily flash sales are on. The next hourly run books the slots of the next 36 hours.",
    })
    expect(saved).toEqual([{ settings: { enabled: true, modelIds: [...SINGLE_OPTIONS], offAmount: 100, stock: 1 }, who: "tim" }])
    expect(calls).toEqual([])
  })

  it.each([
    ["an option that is not a single product", { enabled: true, modelIds: [1] }],
    ["no option while on", { enabled: true, modelIds: [] }],
    ["the same option twice", { enabled: true, modelIds: [SINGLE_OPTIONS[0], SINGLE_OPTIONS[0]] }],
    ["something that is not a switch", { enabled: "yes", modelIds: SINGLE_OPTIONS }],
    ["nothing", null],
  ])("refuses %s", async (_label, input) => {
    const { saved, toggle } = setup()
    expect(await toggle(input)).toMatchObject({ success: false })
    expect(saved).toEqual([])
  })

  it("switching off removes upcoming sessions and switches off the running one, never a Seller Centre one", async () => {
    const { calls, saved, updates, toggle } = setup([
      row(1, 900, -2, 6),
      row(2, 901, 4, 6),
      row(3, null, 10, 6, "failed"),
      row(4, 903, -30, 6),
      row(5, 904, 16, 6, "removed"),
    ])
    expect(await toggle({ enabled: false, modelIds: SINGLE_OPTIONS })).toEqual({
      success: true,
      message: "Daily flash sales are off. Booked slots were taken off Shopee.",
    })
    expect(saved[0].settings.enabled).toBe(false)
    expect(calls).toEqual(["switchOff 900", "remove 901"])
    expect(updates).toEqual([
      [1, { state: "removed", message: "Switched off." }],
      [2, { state: "removed", message: "Switched off." }],
    ])
  })

  it("stays off and asks to try again when Shopee is not connected", async () => {
    const { saved, toggle } = setup([row(2, 901, 4, 6)], { connected: false })
    expect(await toggle({ enabled: false, modelIds: SINGLE_OPTIONS })).toEqual({
      success: false,
      error: "Daily flash sales are off, but the booked slots are still on Shopee. The connection to Shopee is being renewed. Switch off again in 15 minutes.",
    })
    expect(saved[0].settings.enabled).toBe(false)
  })

  it("says which slots Shopee kept", async () => {
    const { toggle } = setup([row(2, 901, 4, 6)], { refuse: true })
    expect(await toggle({ enabled: false, modelIds: SINGLE_OPTIONS })).toEqual({
      success: false,
      error: "Daily flash sales are off, but Shopee kept 1 booked slot. Shopee said: cannot delete now",
    })
  })
})
