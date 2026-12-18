import { describe, expect, it } from "vitest"

import { bundleOrder, bundleRestockLoss, checkBundle, cheaperPacks, countPieces, parseBundle, suggestBundle, tiersText, type BundleDraft } from "./bundles"
import type { ExtraOption, ExtrasCatalog, OpenOffer } from "./extras"

const NOW = new Date("2026-12-17T03:00:00Z")
const option = (itemId: number, label: string, price: number, cost: number | null, extra: Partial<ExtraOption> = {}): ExtraOption => ({
  itemId, modelId: 1, label, listing: label, isKit: false, packs: 1, price, cost, lowest: cost, withAds: null, counted: 50, ...extra,
})
const catalog: ExtrasCatalog = {
  feeRate: 0.28,
  packagingCost: 0,
  listings: [
    { itemId: 10, label: "Pillow", price: 838_000, hasUnlinked: false },
    { itemId: 20, label: "Mask", price: 218_000, hasUnlinked: false },
    { itemId: 30, label: "Plug", price: 88_000, hasUnlinked: false },
    { itemId: 40, label: "Kit", price: null, hasUnlinked: false },
  ],
  options: [
    option(10, "Pillow", 838_000, 257_720, { withAds: 500_000 }),
    option(20, "Mask", 218_000, 62_000),
    option(30, "Plug", 88_000, 10_000),
    option(40, "Kit", 306_000, 81_399, { isKit: true, counted: null }),
  ],
}
const draft = (extra: Partial<BundleDraft> = {}): BundleDraft => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Buy more",
  itemIds: [20, 30],
  tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }],
  maxSets: 10,
  startAt: null,
  endAt: "2026-12-31T16:59:00Z",
  ...extra,
})
const check = (change: Partial<BundleDraft>, shop = catalog, open: OpenOffer[] = []) =>
  checkBundle(draft(change), shop, open, NOW).map((error) => error.replace(/ /g, " "))

describe("parseBundle", () => {
  it("keeps what the form sends, with a tidy name", () => {
    expect(parseBundle({ ...draft({ name: " Buy more " }), extra: 1, tiers: [{ pieces: 2, percent: 5, x: 1 }, { pieces: 3, percent: 10 }] })).toEqual(draft())
  })
  it.each<[string, unknown]>([
    ["nothing", null],
    ["no ID", { ...draft(), id: "x" }],
    ["no name", { ...draft(), name: 5 }],
    ["text as products", { ...draft(), itemIds: ["20"] }],
    ["no steps", { ...draft(), tiers: undefined }],
    ["a step without a discount", { ...draft(), tiers: [{ pieces: 2 }] }],
    ["an empty step", { ...draft(), tiers: [null] }],
    ["text as a limit", { ...draft(), maxSets: "10" }],
    ["a start that is no date", { ...draft(), startAt: "soon" }],
    ["no end", { ...draft(), endAt: null }],
  ])("refuses %s", (_, input) => expect(parseBundle(input)).toBeNull())
})

describe("checkBundle", () => {
  it("accepts a good bundle, also with one product or equal discounts", () => {
    expect(check({})).toEqual([])
    expect(check({ itemIds: [30], tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 5 }] })).toEqual([])
  })

  it.each<[string, Partial<BundleDraft>, RegExp]>([
    ["no name", { name: " " }, /name/],
    ["a long name", { name: "x".repeat(26) }, /25 letters/],
    ["no products", { itemIds: [] }, /Pick the products/],
    ["a product that is not on sale", { itemIds: [99] }, /not on sale/],
    ["no steps", { tiers: [] }, /1 to 3 steps/],
    ["four steps", { tiers: [2, 3, 4, 5].map((pieces) => ({ pieces, percent: 5 })) }, /1 to 3 steps/],
    ["one piece", { tiers: [{ pieces: 1, percent: 5 }] }, /2 to 100 pieces/],
    ["too many pieces", { tiers: [{ pieces: 101, percent: 5 }] }, /2 to 100 pieces/],
    ["half a percent", { tiers: [{ pieces: 2, percent: 2.5 }] }, /1 to 89/],
    ["no percentage", { tiers: [{ pieces: 2, percent: 0 }] }, /1 to 89/],
    ["90 percent", { tiers: [{ pieces: 2, percent: 90 }] }, /1 to 89/],
    ["steps out of order", { tiers: [{ pieces: 3, percent: 5 }, { pieces: 2, percent: 10 }] }, /more pieces than the one before/],
    ["the same number twice", { tiers: [{ pieces: 2, percent: 5 }, { pieces: 2, percent: 10 }] }, /more pieces than the one before/],
    ["a later step with less", { tiers: [{ pieces: 2, percent: 10 }, { pieces: 3, percent: 5 }] }, /at least the discount/],
    ["no sets", { maxSets: 0 }, /1 to 100/],
    ["too many sets", { maxSets: 101 }, /1 to 100/],
    ["a loss", { tiers: [{ pieces: 2, percent: 89 }] }, /2 x Mask loses money with this bundle: about Rp 89\.469/],
    ["no end", { endAt: "" }, /Pick the dates/],
    ["a start in the past", { startAt: "2026-12-17T02:59:00Z" }, /already passed/],
    ["half an hour", { startAt: "2026-12-18T00:00:00Z", endAt: "2026-12-18T00:30:00Z" }, /1 hour after/],
    ["seven months", { endAt: "2027-07-17T00:00:00Z" }, /6 months/],
  ])("refuses %s", (_, change, message) => {
    const errors = check(change)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(message)
  })

  it("refuses products whose profit is unknown", () => {
    expect(check({}, { ...catalog, options: catalog.options.map((row) => (row.itemId === 30 ? { ...row, cost: null } : row)) })[0]).toMatch(/Plug has no product cost/)
    expect(check({}, { ...catalog, options: catalog.options.map((row) => (row.itemId === 30 ? { ...row, price: 0 } : row)) })[0]).toMatch(/Plug has no price/)
    expect(check({}, { ...catalog, listings: catalog.listings.map((row) => ({ ...row, hasUnlinked: row.itemId === 20 })) })[0]).toMatch(/not linked/)
  })

  it("refuses a product that another offer has at the same time", () => {
    const other = { name: "Pillow + mask", itemIds: [10, 20], startAt: "2026-12-16T00:00:00Z", endAt: "2026-12-31T16:59:00Z" }
    expect(check({}, catalog, [other])).toEqual([expect.stringMatching(/^Mask is already in "Pillow \+ mask" until 31 Dec.*gift or bundle deal at a time/)])
    expect(check({ itemIds: [30] }, catalog, [other])).toEqual([])
    expect(check({ startAt: "2027-01-01T00:00:00Z", endAt: "2027-01-31T00:00:00Z" }, catalog, [other])).toEqual([])
  })
})

describe("bundleOrder", () => {
  it("finds the order that earns the least, over all steps", () => {
    // 2 x (88,000 x 0.95 x 0.72 - 10,000), less than 3 at 10% off.
    expect(bundleOrder(draft(), catalog)).toEqual({ basket: "2 x Plug", left: 100_384, withAd: null })
    // A deep second step is the worst one.
    expect(bundleOrder(draft({ itemIds: [30], tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 80 }] }), catalog)).toMatchObject({ basket: "3 x Plug", left: 8_016 })
  })
  it("pays for packaging once and for the ad that brought the first piece", () => {
    const { left, withAd } = bundleOrder(draft({ itemIds: [10, 30], tiers: [{ pieces: 2, percent: 5 }] }), catalog)!
    expect(left).toBe(100_384)
    expect(withAd).toEqual({ basket: "1 x Pillow and 1 x Plug", left: Math.round(838_000 * 0.95 * 0.72 - 257_720 - (500_000 * 0.72 - 257_720) + 50_192) })
    expect(bundleOrder(draft(), { ...catalog, packagingCost: 3_000 })!.left).toBe(97_384)
  })
  it("says nothing without products, steps or costs", () => {
    expect(bundleOrder(draft({ itemIds: [] }), catalog)).toBeNull()
    expect(bundleOrder(draft({ tiers: [] }), catalog)).toBeNull()
    expect(bundleOrder(draft({ tiers: [{ pieces: 0, percent: 5 }] }), catalog)).toBeNull()
    expect(bundleOrder(draft(), { ...catalog, options: catalog.options.map((row) => ({ ...row, cost: null })) })).toBeNull()
  })
})

describe("bundleRestockLoss", () => {
  const old = option(30, "Old plug", 50_000, 40_000)
  it("warns about an option that is sold out now", () => {
    expect(bundleRestockLoss(draft(), [old], catalog)).toEqual({ basket: "3 x Old plug", left: 3 * (50_000 * 0.9 * 0.72 - 40_000) })
    expect(bundleRestockLoss(draft(), [{ ...old, itemId: 10 }], catalog)).toBeNull()
    expect(bundleRestockLoss(draft(), [{ ...old, cost: null }], catalog)).toBeNull()
    expect(bundleRestockLoss(draft(), [{ ...old, cost: 10_000 }], catalog)).toBeNull()
  })
})

describe("cheaperPacks", () => {
  const packs = (price: number) => ({ ...catalog, options: [...catalog.options, option(30, "Plug, pack of 2", price, 20_000, { modelId: 2, packs: 2 })] })
  it("finds a pack that costs no more than as many single ones in the bundle", () => {
    expect(cheaperPacks(draft(), packs(166_000))).toEqual([{ label: "Plug, pack of 2", packPrice: 166_000, pieces: 2, bundlePrice: 167_200 }])
    expect(cheaperPacks(draft(), packs(167_200))).toHaveLength(1)
  })
  it("says nothing about a dearer pack, another number of pieces or another product", () => {
    expect(cheaperPacks(draft(), packs(170_000))).toEqual([])
    expect(cheaperPacks(draft({ tiers: [{ pieces: 3, percent: 10 }] }), packs(166_000))).toEqual([])
    expect(cheaperPacks(draft({ itemIds: [20] }), packs(166_000))).toEqual([])
  })
})

describe("countPieces", () => {
  const line = (sku: string, quantity: number) => ({ sku, quantity, amount: quantity * 1000 })
  it("counts orders with enough pieces of the products together", () => {
    const orders = [[line("Mask", 1), line("Plug", 1)], [line("Plug", 3)], [line("Mask", 1), line("Pillow", 4)], [line("Pillow", 2)]]
    expect(countPieces(orders, new Set(["Mask", "Plug"]), 2)).toEqual({ orders: 3, reached: 2 })
  })
})

describe("tiersText", () => {
  it("reads as an offer", () => {
    expect(tiersText(draft().tiers)).toBe("Buy 2 for 5% off, buy 3 for 10% off")
  })
})

describe("suggestBundle", () => {
  const tiers = [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }]
  it("is for the two cheapest products, or the one that is free", () => {
    expect(suggestBundle(catalog, new Set())).toEqual({ itemIds: [30, 20], tiers })
    expect(suggestBundle(catalog, new Set([20]))).toEqual({ itemIds: [30], tiers })
  })
  it("has none when they are taken, unknown or lose money", () => {
    expect(suggestBundle(catalog, new Set([20, 30]))).toBeNull()
    expect(suggestBundle({ ...catalog, listings: catalog.listings.map((row) => ({ ...row, hasUnlinked: true })) }, new Set())).toBeNull()
    expect(suggestBundle({ ...catalog, options: catalog.options.map((row) => ({ ...row, cost: 200_000 })) }, new Set())).toBeNull()
  })
})
