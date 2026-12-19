import { describe, expect, it } from "vitest"

import type { BoostRun } from "@/lib/shopee/boost/store"
import { SINGLE_LISTINGS } from "./boost"
import { boostView } from "./boost-query"

const [EARPLUG, EYE_MASK, PILLOW] = SINGLE_LISTINGS
const run = (at: string, status: BoostRun["status"], boosted: number[] = [], refused: BoostRun["refused"] = [], message: string | null = null): BoostRun => ({
  at, status, boosted, refused, message,
})

describe("boostView", () => {
  it("shows each single listing with its last boost, next boost and a refusal since then", () => {
    const runs = [
      run("2026-12-19T05:05:08Z", "failed", [EARPLUG], [{ itemId: PILLOW, reason: "boost limit reached" }], "Shopee did not boost 1 listing: boost limit reached"),
      run("2026-12-19T04:05:01Z", "ok"),
      run("2026-12-19T01:05:09Z", "ok", [EARPLUG, EYE_MASK, PILLOW]),
    ]
    const view = boostView({ enabled: true, itemIds: [EARPLUG, PILLOW] }, runs, 1)
    expect(view.listings).toEqual([
      { itemId: EARPLUG, name: "CalmiCloud Earplug", chosen: true, lastBoosted: "2026-12-19T05:05:08Z", nextBoost: "2026-12-19T09:05:08.000Z", refusal: null },
      { itemId: EYE_MASK, name: "LumiCloud Eye Mask", chosen: false, lastBoosted: "2026-12-19T01:05:09Z", nextBoost: null, refusal: null },
      { itemId: PILLOW, name: "CerviCloud Pillow", chosen: true, lastBoosted: "2026-12-19T01:05:09Z", nextBoost: "2026-12-19T05:05:09.000Z", refusal: "boost limit reached" },
    ])
    expect(view.lastRun).toEqual({ status: "failed", at: "2026-12-19T05:05:08Z", message: "Shopee did not boost 1 listing: boost limit reached" })
    expect(view.failedInARow).toBe(1)
  })

  it("drops a refusal once the listing was boosted after it", () => {
    const runs = [run("2026-12-19T06:05:03Z", "ok", [PILLOW]), run("2026-12-19T05:05:08Z", "failed", [], [{ itemId: PILLOW, reason: "limit" }])]
    expect(boostView({ enabled: true, itemIds: [PILLOW] }, runs, 0).listings[2].refusal).toBeNull()
  })

  it("has no dates before the first boost, and no next boost while switched off", () => {
    const view = boostView({ enabled: false, itemIds: [...SINGLE_LISTINGS] }, [run("2026-12-19T05:05:00Z", "off")], 0)
    expect(view.listings.every((listing) => listing.lastBoosted === null && listing.nextBoost === null)).toBe(true)
    expect(view.lastRun).toEqual({ status: "off", at: "2026-12-19T05:05:00Z", message: null })
  })
})
