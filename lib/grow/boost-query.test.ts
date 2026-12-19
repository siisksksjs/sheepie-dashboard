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
      run("2026-12-19T05:05:08Z", "ok", [EARPLUG], [{ itemId: PILLOW, reason: "boost limit reached" }], "Shopee did not boost 1 listing: boost limit reached"),
      run("2026-12-19T04:05:01Z", "ok"),
      run("2026-12-19T01:05:09Z", "ok", [EARPLUG, EYE_MASK, PILLOW]),
    ]
    const view = boostView({ enabled: true, itemIds: [EARPLUG, PILLOW] }, runs, 1)
    expect(view.listings).toEqual([
      { itemId: EARPLUG, name: "CalmiCloud Earplug", chosen: true, lastBoosted: "2026-12-19T05:05:08Z", nextBoost: "2026-12-19T09:05:08.000Z", refusal: null, refusedInARow: 0 },
      { itemId: EYE_MASK, name: "LumiCloud Eye Mask", chosen: false, lastBoosted: "2026-12-19T01:05:09Z", nextBoost: null, refusal: null, refusedInARow: 0 },
      { itemId: PILLOW, name: "CerviCloud Pillow", chosen: true, lastBoosted: "2026-12-19T01:05:09Z", nextBoost: "2026-12-19T05:05:09.000Z", refusal: "boost limit reached", refusedInARow: 1 },
    ])
    expect(view.lastRun).toEqual({ status: "ok", at: "2026-12-19T05:05:08Z", message: "Shopee did not boost 1 listing: boost limit reached" })
    expect(view.failedInARow).toBe(1)
  })

  it("drops a refusal once the listing was boosted after it", () => {
    const runs = [run("2026-12-19T06:05:03Z", "ok", [PILLOW]), run("2026-12-19T05:05:08Z", "failed", [], [{ itemId: PILLOW, reason: "limit" }])]
    expect(boostView({ enabled: true, itemIds: [PILLOW] }, runs, 0).listings[2].refusal).toBeNull()
  })

  it("counts refusals in a row per listing, so one refused listing does not hide the others' boosts", () => {
    const refused = [{ itemId: EYE_MASK, reason: "item is not eligible" }]
    const runs = [run("2026-12-19T06:05:00Z", "ok", [], refused), run("2026-12-19T05:05:00Z", "ok", [EARPLUG], refused), run("2026-12-19T04:05:00Z", "ok", [], refused)]
    const view = boostView({ enabled: true, itemIds: [EARPLUG, EYE_MASK] }, runs, 0)
    expect(view.listings[1]).toMatchObject({ refusal: "item is not eligible", refusedInARow: 3 })
    expect(view.listings[0]).toMatchObject({ lastBoosted: "2026-12-19T05:05:00Z", refusal: null, refusedInARow: 0 })
  })

  it("drops an old refusal once a later run found the listing boosted, as after a boost by hand", () => {
    const runs = [run("2026-12-19T06:05:00Z", "ok"), run("2026-12-19T05:05:00Z", "ok", [], [{ itemId: PILLOW, reason: "limit" }])]
    expect(boostView({ enabled: true, itemIds: [PILLOW] }, runs, 0).listings[2]).toMatchObject({ refusal: null, refusedInARow: 0 })
  })

  it("shows no refusal for a listing that is unticked or while switched off", () => {
    const runs = [run("2026-12-19T05:05:00Z", "ok", [], [{ itemId: PILLOW, reason: "limit" }])]
    expect(boostView({ enabled: true, itemIds: [EARPLUG] }, runs, 0).listings[2].refusal).toBeNull()
    expect(boostView({ enabled: false, itemIds: [PILLOW] }, runs, 0).listings[2].refusal).toBeNull()
  })

  it("has no dates before the first boost, and no next boost while switched off", () => {
    const view = boostView({ enabled: false, itemIds: [...SINGLE_LISTINGS] }, [run("2026-12-19T05:05:00Z", "off")], 0)
    expect(view.listings.every((listing) => listing.lastBoosted === null && listing.nextBoost === null)).toBe(true)
    expect(view.lastRun).toEqual({ status: "off", at: "2026-12-19T05:05:00Z", message: null })
  })
})
