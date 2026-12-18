import { describe, expect, it } from "vitest"

import { addTier, bundleFrom, firstBundle } from "./bundles-form"
import type { ExtrasCatalog } from "./extras"

const NOW = new Date("2026-12-16T18:00:00Z") // 17 December in Jakarta
const catalog: ExtrasCatalog = {
  feeRate: 0.28, packagingCost: 0, options: [],
  listings: [{ itemId: 20, label: "Mask", price: 218_000, hasUnlinked: false }, { itemId: 30, label: "Plug", price: 88_000, hasUnlinked: false }],
}
const tiers = [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }]
const saved = { id: "b1", name: "Buy more", items: [{ itemId: 20 }, { itemId: 99 }], tiers, maxSets: 4 }

describe("bundleFrom", () => {
  it("starts from the suggestion, an older bundle or nothing", () => {
    expect(bundleFrom("suggestion", { itemIds: [30], tiers }, [])).toEqual({ itemIds: [30], tiers })
    expect(bundleFrom("b1", null, [saved])).toEqual({ name: "Buy more", itemIds: [20, 99], tiers, maxSets: 4 })
    expect(bundleFrom("other", { itemIds: [30], tiers }, [saved])).toBeNull()
    expect(bundleFrom(undefined, { itemIds: [30], tiers }, [saved])).toBeNull()
  })
})

describe("firstBundle", () => {
  it("is empty apart from sensible defaults", () => {
    expect(firstBundle("id", null, catalog, NOW)).toEqual({
      id: "id", name: "Bundle 17 Dec", itemIds: [], tiers: [{ pieces: 2, percent: 5 }], maxSets: 10, startAt: null, endAt: "2026-12-31T16:59:00.000Z",
    })
  })
  it("copies an older bundle without products that are gone", () => {
    expect(firstBundle("id", bundleFrom("b1", null, [saved]), catalog, NOW)).toMatchObject({ name: "Buy more", itemIds: [20], tiers, maxSets: 4 })
  })
})

describe("addTier", () => {
  it("asks for one more piece and the same discount or more", () => {
    expect(addTier([{ pieces: 2, percent: 5 }])).toEqual(tiers)
    expect(addTier([{ pieces: 2, percent: 88 }])[1]).toEqual({ pieces: 3, percent: 89 })
  })
})
