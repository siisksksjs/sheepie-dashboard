import { describe, expect, it } from "vitest"

import type { ExtraOption, ExtrasCatalog } from "./extras"
import {
  checkVoucher, countReach, discountAt, parseVoucher, restockLoss, stackedBundleLoss, stackedExtraLoss, stackedLoss, suggestVoucher, voucherOrder,
  type OpenBundle, type OpenExtra, type OpenGift, type VoucherDraft,
} from "./vouchers"

const NOW = new Date("2026-12-17T03:00:00Z")
const option = (itemId: number, modelId: number, label: string, price: number, cost: number | null, extra: Partial<ExtraOption> = {}): ExtraOption => ({
  itemId, modelId, label, listing: label, isKit: false, packs: 1, price, cost, lowest: cost, withAds: null, counted: 50, ...extra,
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
    option(10, 1, "Pillow", 838_000, 257_720, { withAds: 500_000 }),
    option(20, 2, "Mask", 218_000, 62_000),
    option(30, 3, "Plug", 88_000, 10_000),
    option(40, 4, "Kit", 306_000, 81_399, { isKit: true, counted: null }),
  ],
}
const draft = (extra: Partial<VoucherDraft> = {}): VoucherDraft => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Add one more",
  code: "HEMAT",
  wholeShop: false,
  itemIds: [20, 30],
  shown: "everyone",
  percent: null,
  amount: 15_000,
  minSpend: 300_000,
  quantity: 100,
  startAt: null,
  endAt: "2026-12-31T16:59:00Z",
  ...extra,
})
const plain = (errors: string[]) => errors.map((error) => error.replace(/ /g, " "))

describe("parseVoucher", () => {
  it("keeps what the form sends, with a tidy name and code", () => {
    expect(parseVoucher({ ...draft(), name: " Add one more ", code: "hemat", extra: 1 })).toEqual(draft())
  })
  it.each([
    ["no ID", { id: "x" }],
    ["a name that is no text", { name: 5 }],
    ["a product that is no number", { itemIds: ["20"] }],
    ["an unknown audience", { shown: "friends" }],
    ["an amount that is no number", { amount: "15000" }],
    ["a percentage that is no number", { percent: "5" }],
    ["no choice about the whole shop", { wholeShop: undefined }],
    ["an end that is no date", { endAt: "" }],
    ["a start that is no date", { startAt: "soon" }],
  ])("refuses %s", (_, change) => {
    expect(parseVoucher({ ...draft(), ...change })).toBeNull()
  })
  it("refuses nothing at all", () => {
    expect(parseVoucher(null)).toBeNull()
  })
})

describe("discountAt", () => {
  it("is the amount, or the percentage up to its maximum", () => {
    expect(discountAt(draft(), 500_000)).toBe(15_000)
    expect(discountAt(draft({ percent: 5, amount: 20_000 }), 300_000)).toBe(15_000)
    expect(discountAt(draft({ percent: 5, amount: 20_000 }), 900_000)).toBe(20_000)
  })
})

describe("checkVoucher", () => {
  it("accepts a good voucher", () => {
    expect(checkVoucher(draft(), catalog, NOW)).toEqual([])
    expect(checkVoucher(draft({ percent: 5, amount: 20_000 }), catalog, NOW)).toEqual([])
    expect(checkVoucher(draft({ wholeShop: true, itemIds: [] }), catalog, NOW)).toEqual([])
  })

  it.each<[string, Partial<VoucherDraft>, RegExp]>([
    ["no name", { name: " " }, /name/],
    ["a long name", { name: "x".repeat(41) }, /40 letters/],
    ["no code", { code: "" }, /1 to 5/],
    ["a long code", { code: "HEMATS" }, /1 to 5/],
    ["a code with signs", { code: "A-B" }, /1 to 5/],
    ["no products", { itemIds: [] }, /Pick the products/],
    ["a product that is not on sale", { itemIds: [99] }, /not on sale/],
    ["no amount", { amount: 0 }, /Enter the discount/],
    ["half a rupiah", { amount: 1000.5 }, /Enter the discount/],
    ["100 percent", { percent: 100 }, /1 to 90/],
    ["half a percent", { percent: 2.5 }, /1 to 90/],
    ["no maximum", { percent: 5, amount: 0 }, /maximum/],
    ["a maximum with zeros too many", { percent: 5, amount: 20_000_001 }, /cannot be more than/],
    ["a maximum below the first discount", { percent: 10, amount: 20_000 }, /at least Rp 30\.000/],
    ["no lowest spend", { minSpend: 0 }, /lowest spend/],
    ["a lowest spend with zeros too many", { minSpend: 30_000_000 }, /20\.000\.000/],
    ["a discount as large as the spend", { minSpend: 15_000 }, /above the discount/],
    ["no uses", { quantity: 0 }, /1 to 10\.000/],
    ["too many uses", { quantity: 10_001 }, /1 to 10\.000/],
    ["a loss", { amount: 250_000 }, /loses money with this voucher/],
    ["no end", { endAt: "" }, /Pick the dates/],
    ["a start in the past", { startAt: "2026-12-17T02:59:00Z" }, /already passed/],
    ["half an hour", { startAt: "2026-12-18T00:00:00Z", endAt: "2026-12-18T00:30:00Z" }, /1 hour after/],
    ["four months", { endAt: "2027-04-17T00:00:00Z" }, /3 months/],
  ])("refuses %s", (_, change, message) => {
    const errors = plain(checkVoucher(draft(change), catalog, NOW))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(message)
  })

  it("refuses products whose profit is unknown", () => {
    const costless = { ...catalog, options: catalog.options.map((row) => (row.itemId === 30 ? { ...row, cost: null } : row)) }
    expect(checkVoucher(draft(), costless, NOW)[0]).toMatch(/Plug has no product cost/)
    const unlinked = { ...catalog, listings: catalog.listings.map((row) => ({ ...row, hasUnlinked: row.itemId === 40 })) }
    expect(checkVoucher(draft(), unlinked, NOW)).toEqual([])
    expect(checkVoucher(draft({ wholeShop: true, itemIds: [] }), unlinked, NOW)[0]).toMatch(/not linked/)
  })
})

describe("voucherOrder", () => {
  it("finds the order that earns the least", () => {
    expect(voucherOrder(draft(), catalog)).toMatchObject({ basket: "1 x Mask and 1 x Plug", left: 137_520 })
    expect(voucherOrder(draft({ wholeShop: true, itemIds: [] }), catalog)).toMatchObject({ basket: "1 x Kit" })
  })
})

describe("stackedLoss", () => {
  const gift: OpenGift = { name: "Free plug", itemIds: [20], minSpend: 200_000, giftCost: 150_000, startAt: "2026-12-20T00:00:00Z", endAt: "2026-12-20T08:00:00Z" }
  const when = { start: new Date("2026-12-17T04:00:00Z"), end: new Date("2026-12-31T00:00:00Z") }
  const voucher = { ...draft({ itemIds: [20], minSpend: 200_000 }), ...when }

  it("adds the gift to the voucher when one order can have both", () => {
    const loss = stackedLoss(voucher, gift, catalog)!
    // (218,000 - 15,000) x 0.72 - 62,000 - 150,000
    expect(loss).toEqual({ basket: "1 x Mask", left: -65_840 })
  })
  it("uses the higher of the two lowest spends", () => {
    expect(stackedLoss(voucher, { ...gift, minSpend: 600_000 }, catalog)).toBeNull()
  })
  it("says nothing without a loss, shared products or shared time", () => {
    expect(stackedLoss(voucher, { ...gift, giftCost: 10_000 }, catalog)).toBeNull()
    expect(stackedLoss(voucher, { ...gift, itemIds: [10] }, catalog)).toBeNull()
    expect(stackedLoss(voucher, { ...gift, startAt: "2027-01-01T00:00:00Z", endAt: "2027-01-02T00:00:00Z" }, catalog)).toBeNull()
  })
  it("names an order that really gets the gift", () => {
    // Masks that earn little reach the same spend, but have no gift.
    const thin = { ...catalog, options: catalog.options.map((row) => (row.itemId === 20 ? { ...row, cost: 150_000 } : row)) }
    const pillowGift = { ...gift, itemIds: [10], minSpend: 838_000, giftCost: 340_000 }
    const all = { ...voucher, wholeShop: true, itemIds: [] }
    expect(stackedLoss(all, pillowGift, catalog)).toEqual({ basket: "1 x Pillow", left: Math.round((838_000 - 15_000) * 0.72) - 257_720 - 340_000 })
    expect(stackedLoss(all, { ...pillowGift, giftCost: 330_000 }, thin)).toBeNull()
  })
  it("knows that a whole-shop voucher shares everything", () => {
    expect(stackedLoss({ ...voucher, wholeShop: true, itemIds: [] }, gift, catalog)).not.toBeNull()
  })
})

describe("stackedExtraLoss", () => {
  const shop: ExtrasCatalog = {
    feeRate: 0.17, packagingCost: 3_000,
    listings: [{ itemId: 1, label: "A", price: 88_000, hasUnlinked: false }, { itemId: 2, label: "B", price: 260_000, hasUnlinked: false }],
    options: [option(1, 1, "A", 88_000, 40_000), option(2, 2, "B", 260_000, 180_000)],
  }
  const voucher = { ...draft({ itemIds: [1, 2], amount: 40_000 }), start: new Date("2026-12-17T04:00:00Z"), end: new Date("2026-12-31T00:00:00Z") }
  const extra: OpenExtra = {
    name: "Add B", mainItemIds: [1], extras: [{ itemId: 2, label: "B", price: 217_000, cost: 180_000 }], startAt: "2026-12-18T00:00:00Z", endAt: "2026-12-30T00:00:00Z",
  }

  it("finds the loss when a cheaper extra helps to reach the lowest spend", () => {
    expect(voucherOrder(voucher, shop)!.left).toBe(32_640)
    // (88,000 + 217,000 - 40,000) x 0.83 - 220,000 - 3,000
    expect(stackedExtraLoss(voucher, extra, shop)).toEqual({ basket: "1 x B as an extra and 1 x A", left: -3_050 })
  })
  it("counts the main product also when the voucher is not for it", () => {
    const other = { ...extra, mainItemIds: [3] }
    const more = { ...shop, options: [...shop.options, option(3, 3, "C", 500_000, 100_000)] }
    expect(stackedExtraLoss({ ...voucher, itemIds: [2], minSpend: 200_000 }, other, more)).toBeNull()
  })
  it("says nothing at another time or for an extra outside the voucher", () => {
    expect(stackedExtraLoss(voucher, { ...extra, startAt: "2027-01-01T00:00:00Z", endAt: "2027-01-02T00:00:00Z" }, shop)).toBeNull()
    expect(stackedExtraLoss({ ...voucher, itemIds: [1] }, extra, shop)).toBeNull()
  })
})

describe("stackedBundleLoss", () => {
  const shop: ExtrasCatalog = {
    feeRate: 0.2, packagingCost: 0,
    listings: [{ itemId: 1, label: "A", price: 100_000, hasUnlinked: false }, { itemId: 2, label: "B", price: 400_000, hasUnlinked: false }],
    options: [option(1, 1, "A", 100_000, 60_000), option(2, 2, "B", 400_000, 100_000)],
  }
  const voucher = { ...draft({ itemIds: [1], amount: 40_000, minSpend: 300_000 }), start: new Date("2026-12-17T04:00:00Z"), end: new Date("2026-12-31T00:00:00Z") }
  const bundle: OpenBundle = {
    name: "Buy more", itemIds: [1], tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }], startAt: "2026-12-18T00:00:00Z", endAt: "2026-12-30T00:00:00Z",
  }

  it("finds the loss when the bundle price and the voucher are used together", () => {
    expect(voucherOrder(voucher, shop)!.left).toBe(28_000)
    // 3 x (90,000 x 0.8 - 60,000) - 40,000 x 0.8 = 4,000, so a little more voucher loses money.
    expect(stackedBundleLoss(voucher, bundle, shop)).toBeNull()
    expect(stackedBundleLoss({ ...voucher, amount: 50_000 }, bundle, shop)).toEqual({ basket: "3 x A at 10% off", left: -4_000 })
  })
  it("also counts an order that reached the lowest spend before the bundle discount", () => {
    const loss = stackedBundleLoss({ ...voucher, amount: 50_000 }, { ...bundle, tiers: [{ pieces: 3, percent: 12 }] }, shop)
    expect(loss).toEqual({ basket: "3 x A at 12% off", left: 3 * (88_000 * 0.8 - 60_000) - 40_000 })
  })
  it("needs the pieces of the step", () => {
    // One B at half price with this voucher would lose money, two do not.
    const deep = { ...bundle, itemIds: [2], tiers: [{ pieces: 2, percent: 50 }] }
    expect(stackedBundleLoss({ ...voucher, itemIds: [2], amount: 120_000, minSpend: 150_000 }, deep, shop)).toBeNull()
  })
  it("says nothing at another time or for other products", () => {
    expect(stackedBundleLoss({ ...voucher, amount: 50_000 }, { ...bundle, startAt: "2027-01-01T00:00:00Z", endAt: "2027-01-02T00:00:00Z" }, shop)).toBeNull()
    expect(stackedBundleLoss({ ...voucher, amount: 50_000 }, { ...bundle, itemIds: [2] }, shop)).toBeNull()
  })
})

describe("restockLoss", () => {
  it("warns about an option that is sold out now", () => {
    const thin = option(20, 9, "Old mask", 300_000, 210_000)
    expect(restockLoss(draft(), [thin], catalog)).toEqual({ basket: "1 x Old mask", left: Math.round(285_000 * 0.72) - 210_000 })
    expect(restockLoss(draft(), [{ ...thin, itemId: 10 }], catalog)).toBeNull()
    expect(restockLoss(draft(), [{ ...thin, cost: null }], catalog)).toBeNull()
    expect(restockLoss(draft(), [{ ...thin, cost: 100_000 }], catalog)).toBeNull()
  })
})

describe("countReach", () => {
  const orders = [
    [{ sku: "Mask", amount: 218_000, quantity: 1 }, { sku: "Plug", amount: 88_000, quantity: 1 }],
    [{ sku: "Mask", amount: 218_000, quantity: 1 }, { sku: "Pillow", amount: 838_000, quantity: 1 }],
    [{ sku: "Pillow", amount: 838_000, quantity: 1 }],
    [{ sku: "Plug", amount: 0, quantity: 1 }],
  ]
  it("counts only what the voucher is for", () => {
    expect(countReach(orders, new Set(["Mask", "Plug"]), 300_000)).toEqual({ orders: 2, reached: 1 })
  })
  it("counts everything for the whole shop", () => {
    expect(countReach(orders, null, 300_000)).toEqual({ orders: 3, reached: 3 })
  })
})

describe("suggestVoucher", () => {
  it("asks buyers of one cheap product to add the other", () => {
    expect(suggestVoucher(catalog)).toEqual({ wholeShop: false, itemIds: [30, 20], percent: null, amount: 15_000, minSpend: 300_000 })
  })
  it("has none when the dearer product reaches the spend alone, or it would lose money", () => {
    const listing = (itemId: number, price: number) => ({ itemId, label: String(itemId), price, hasUnlinked: false })
    expect(suggestVoucher({ ...catalog, listings: [listing(20, 218_000), listing(30, 10_000)] })).toBeNull()
    expect(suggestVoucher({ ...catalog, listings: [listing(20, 218_000)] })).toBeNull()
    expect(suggestVoucher({ ...catalog, options: catalog.options.map((row) => ({ ...row, cost: 200_000 })) })).toBeNull()
  })
})
