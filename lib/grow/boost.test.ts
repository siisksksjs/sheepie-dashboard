import { describe, expect, it } from "vitest"

import { DEFAULT_BOOST, planBoost, refusalStreak, SINGLE_LISTINGS, WAIT_MARGIN_MS } from "./boost"

const [EARPLUG, EYE_MASK, PILLOW] = SINGLE_LISTINGS

describe("planBoost", () => {
  it("boosts every chosen listing that is not boosted now", () => {
    expect(planBoost([EARPLUG, EYE_MASK, PILLOW], [])).toEqual({ now: [EARPLUG, EYE_MASK, PILLOW], waitMs: 0 })
  })

  it("leaves a listing that is still boosted, as one boosted by hand", () => {
    expect(planBoost([EARPLUG, PILLOW], [{ itemId: PILLOW, coolDownSeconds: 14_377 }])).toEqual({ now: [EARPLUG], waitMs: 0 })
  })

  it("waits for a cool-down that ends within 4 minutes, then boosts it with the rest", () => {
    expect(planBoost([EARPLUG, EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 3 }])).toEqual({
      now: [EARPLUG, EYE_MASK],
      waitMs: 3_000 + WAIT_MARGIN_MS,
    })
    expect(planBoost([EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 240 }])).toEqual({ now: [EYE_MASK], waitMs: 240_000 + WAIT_MARGIN_MS })
  })

  it("does not wait longer than 4 minutes", () => {
    expect(planBoost([EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 241 }])).toEqual({ now: [], waitMs: 0 })
  })

  it("waits only a second past the end, so boosts drift as little as possible", () => {
    expect(WAIT_MARGIN_MS).toBe(1_000)
  })

  it("only ever plans the chosen single listings", () => {
    expect(planBoost([EARPLUG, 123], [{ itemId: 456, coolDownSeconds: 1 }])).toEqual({ now: [EARPLUG], waitMs: 0 })
  })

  it("starts switched off with the three single listings", () => {
    expect(DEFAULT_BOOST).toEqual({ enabled: false, itemIds: [40426532493, 55952823103, 25697801158] })
  })
})

describe("refusalStreak", () => {
  const run = (status: "ok" | "failed" | "off", boosted: number[] = [], refused: { itemId: number; reason: string }[] = []) => ({ status, boosted, refused })
  const refused = (reason: string) => [{ itemId: EYE_MASK, reason }]

  it("counts refusals in a row from the newest, with the newest reason", () => {
    expect(refusalStreak([run("ok", [EARPLUG], refused("limit")), run("ok", [], refused("old")), run("ok", [EYE_MASK])], EYE_MASK)).toEqual({ count: 2, reason: "limit" })
  })

  it("stops at a run that found it still boosted, as after a boost by hand", () => {
    expect(refusalStreak([run("ok", [], refused("limit")), run("ok"), run("ok", [], refused("older"))], EYE_MASK)).toEqual({ count: 1, reason: "limit" })
  })

  it("looks past runs that broke before boosting, and stops at a run while switched off", () => {
    expect(refusalStreak([run("ok", [], refused("a")), run("failed"), run("ok", [], refused("b")), run("off"), run("ok", [], refused("c"))], EYE_MASK)).toEqual({ count: 2, reason: "a" })
  })

  it("is empty for a listing that was not refused", () => {
    expect(refusalStreak([run("ok", [EARPLUG])], EYE_MASK)).toEqual({ count: 0, reason: null })
  })
})
