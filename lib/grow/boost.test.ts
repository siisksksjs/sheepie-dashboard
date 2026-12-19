import { describe, expect, it } from "vitest"

import { DEFAULT_BOOST, planBoost, SINGLE_LISTINGS, WAIT_MARGIN_MS } from "./boost"

const [EARPLUG, EYE_MASK, PILLOW] = SINGLE_LISTINGS

describe("planBoost", () => {
  it("boosts every chosen listing that is not boosted now", () => {
    expect(planBoost([EARPLUG, EYE_MASK, PILLOW], [])).toEqual({ now: [EARPLUG, EYE_MASK, PILLOW], waitMs: 0 })
  })

  it("leaves a listing that is still boosted, as one boosted by hand", () => {
    expect(planBoost([EARPLUG, PILLOW], [{ itemId: PILLOW, coolDownSeconds: 14_377 }])).toEqual({ now: [EARPLUG], waitMs: 0 })
  })

  it("waits for a cool-down that ends within 2 minutes, then boosts it with the rest", () => {
    expect(planBoost([EARPLUG, EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 3 }])).toEqual({
      now: [EARPLUG, EYE_MASK],
      waitMs: 3_000 + WAIT_MARGIN_MS,
    })
    expect(planBoost([EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 120 }])).toEqual({ now: [EYE_MASK], waitMs: 120_000 + WAIT_MARGIN_MS })
  })

  it("does not wait longer than 2 minutes", () => {
    expect(planBoost([EYE_MASK], [{ itemId: EYE_MASK, coolDownSeconds: 121 }])).toEqual({ now: [], waitMs: 0 })
  })

  it("only ever plans the chosen single listings", () => {
    expect(planBoost([EARPLUG, 123], [{ itemId: 456, coolDownSeconds: 1 }])).toEqual({ now: [EARPLUG], waitMs: 0 })
  })

  it("starts switched off with the three single listings", () => {
    expect(DEFAULT_BOOST).toEqual({ enabled: false, itemIds: [40426532493, 55952823103, 25697801158] })
  })
})
