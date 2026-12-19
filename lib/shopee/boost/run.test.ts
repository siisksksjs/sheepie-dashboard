import { describe, expect, it } from "vitest"

import { SINGLE_LISTINGS, WAIT_MARGIN_MS, type BoostSettings, type Boosted } from "@/lib/grow/boost"
import { ShopeeApiError } from "../client"
import type { BoostAnswer, BoostClient } from "./client"
import { runBoost } from "./run"
import type { BoostOutcome, BoostStore } from "./store"

const [EARPLUG, EYE_MASK, PILLOW] = SINGLE_LISTINGS
const NOW = new Date("2026-12-19T01:05:00Z")

function setup({
  settings = { enabled: true, itemIds: [...SINGLE_LISTINGS] } as BoostSettings,
  connected = true,
  boosted = [] as Boosted[],
  answer = undefined as BoostAnswer | Error | undefined,
  offAfterWait = false,
} = {}) {
  const calls: string[] = []
  const finished: BoostOutcome[] = []
  let reads = 0
  const store = {
    settings: async () => {
      reads += 1
      return offAfterWait && reads > 1 ? { ...settings, enabled: false } : settings
    },
    runStarted: async () => 1,
    runFinished: async (_id: number, outcome: BoostOutcome) => void finished.push(outcome),
  } as unknown as BoostStore
  const client = {
    boosted: async () => (calls.push("boosted"), boosted),
    boost: async (itemIds: number[]) => {
      calls.push(`boost ${itemIds.join(",")}`)
      if (answer instanceof Error) throw answer
      return answer ?? { boosted: itemIds, refused: [] }
    },
  } as unknown as BoostClient
  const run = () =>
    runBoost({
      store,
      now: () => NOW,
      connect: async () => (calls.push("connect"), connected ? client : null),
      sleep: async (ms: number) => void calls.push(`wait ${ms}`),
    })
  return { calls, finished, run }
}

describe("the hourly boost", () => {
  it("does nothing on Shopee while switched off", async () => {
    const { calls, finished, run } = setup({ settings: { enabled: false, itemIds: [...SINGLE_LISTINGS] } })
    expect(await run()).toEqual({ status: "off", boosted: [], refused: [], message: null })
    expect(calls).toEqual([])
    expect(finished).toEqual([{ status: "off", boosted: [], refused: [], message: null }])
  })

  it("fails without touching Shopee while it is not connected", async () => {
    const { calls, run } = setup({ connected: false })
    expect(await run()).toEqual({ status: "failed", boosted: [], refused: [], message: "Shopee is not connected right now." })
    expect(calls).toEqual(["connect"])
  })

  it("boosts the chosen listings whose boost has ended, in one call", async () => {
    const { calls, finished, run } = setup({ boosted: [{ itemId: PILLOW, coolDownSeconds: 9_000 }] })
    expect(await run()).toEqual({ status: "ok", boosted: [EARPLUG, EYE_MASK], refused: [], message: null })
    expect(calls).toEqual(["connect", "boosted", `boost ${EARPLUG},${EYE_MASK}`])
    expect(finished).toHaveLength(1)
  })

  it("only boosts the chosen listings", async () => {
    const { calls, run } = setup({ settings: { enabled: true, itemIds: [PILLOW] } })
    await run()
    expect(calls).toContain(`boost ${PILLOW}`)
  })

  it("makes no boost call when every chosen listing is still boosted", async () => {
    const boosted = SINGLE_LISTINGS.map((itemId) => ({ itemId, coolDownSeconds: 3_000 }))
    const { calls, run } = setup({ boosted })
    expect(await run()).toEqual({ status: "ok", boosted: [], refused: [], message: null })
    expect(calls).toEqual(["connect", "boosted"])
  })

  it("waits for a boost that ends within 2 minutes, so boosts stay in step", async () => {
    const boosted = SINGLE_LISTINGS.map((itemId) => ({ itemId, coolDownSeconds: 4 }))
    const { calls, run } = setup({ boosted })
    expect((await run()).boosted).toEqual([...SINGLE_LISTINGS])
    expect(calls).toEqual(["connect", "boosted", `wait ${4_000 + WAIT_MARGIN_MS}`, `boost ${SINGLE_LISTINGS.join(",")}`])
  })

  it("boosts nothing when switched off while it waited", async () => {
    const { calls, run } = setup({ boosted: [{ itemId: EARPLUG, coolDownSeconds: 30 }], offAfterWait: true })
    expect((await run()).status).toBe("off")
    expect(calls.some((call) => call.startsWith("boost "))).toBe(false)
  })

  it("notes Shopee's reason when it refuses a listing, without failing the run for the others", async () => {
    const { run } = setup({ answer: { boosted: [EARPLUG, EYE_MASK], refused: [{ itemId: PILLOW, reason: "boost limit reached" }] } })
    expect(await run()).toEqual({
      status: "ok",
      boosted: [EARPLUG, EYE_MASK],
      refused: [{ itemId: PILLOW, reason: "boost limit reached" }],
      message: "Shopee did not boost 1 listing: boost limit reached",
    })
  })

  it("fails, in plain words, when the connection breaks", async () => {
    const { finished, run } = setup({ answer: new ShopeeApiError("error_server", "Shopee API: error_server - down") })
    expect(await run()).toEqual({
      status: "failed",
      boosted: [],
      refused: [],
      message: "The connection to Shopee failed before the auto boost was complete.",
    })
    expect(finished).toHaveLength(1)
  })
})
