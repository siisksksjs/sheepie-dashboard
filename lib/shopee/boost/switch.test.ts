import { describe, expect, it } from "vitest"

import { SINGLE_LISTINGS, type BoostSettings } from "@/lib/grow/boost"
import type { BoostStore } from "./store"
import { switchBoost } from "./switch"

const NOW = new Date("2026-12-19T03:00:00Z")

function setup() {
  const saved: { settings: BoostSettings; who: string }[] = []
  const store = {
    settings: async () => ({ enabled: true, itemIds: [SINGLE_LISTINGS[2]] }),
    saveSettings: async (settings: BoostSettings, who: string) => void saved.push({ settings, who }),
  } as unknown as BoostStore
  return { saved, toggle: (input: unknown) => switchBoost(input, "tim", { store, now: () => NOW }) }
}

describe("the auto boost switch", () => {
  it("switches on with the chosen single listings, and boosts nothing itself", async () => {
    const { saved, toggle } = setup()
    expect(await toggle({ enabled: true, itemIds: SINGLE_LISTINGS })).toEqual({
      success: true,
      message: "Auto boost is on. The next hourly run, at 5 past the hour, boosts the listings.",
    })
    expect(saved).toEqual([{ settings: { enabled: true, itemIds: [...SINGLE_LISTINGS] }, who: "tim" }])
  })

  it("switches off, keeps the chosen listings for next time, and says boosts already made run their 4 hours", async () => {
    const { saved, toggle } = setup()
    expect(await toggle({ enabled: false, itemIds: [] })).toEqual({
      success: true,
      message: "Auto boost is off. Listings boosted now stay boosted until their 4 hours end.",
    })
    expect(saved).toEqual([{ settings: { enabled: false, itemIds: [SINGLE_LISTINGS[2]] }, who: "tim" }])
  })

  it.each([
    ["a listing that is not a single listing", { enabled: true, itemIds: [58159358487] }],
    ["no listing while on", { enabled: true, itemIds: [] }],
    ["the same listing twice", { enabled: true, itemIds: [SINGLE_LISTINGS[0], SINGLE_LISTINGS[0]] }],
    ["something that is not a switch", { enabled: "yes", itemIds: SINGLE_LISTINGS }],
    ["nothing", null],
  ])("refuses %s", async (_label, input) => {
    const { saved, toggle } = setup()
    expect(await toggle(input)).toEqual({ success: false, error: "Choose at least one of the single listings." })
    expect(saved).toEqual([])
  })
})
