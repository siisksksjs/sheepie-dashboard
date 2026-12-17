import { describe, expect, it } from "vitest"

import type { ExtraOption, ExtrasCatalog } from "./extras"
import {
  checkVoucher, countReach, discountAt, parseVoucher, stackedLoss, suggestVoucher, voucherOrder,
  type OpenGift, type VoucherDraft,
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
  it("knows that a whole-shop voucher shares everything", () => {
    expect(stackedLoss({ ...voucher, wholeShop: true, itemIds: [] }, gift, catalog)).not.toBeNull()
  })
})

describe("countReach", () => {
  const orders = [
    [{ sku: "Mask", amount: 218_000 }, { sku: "Plug", amount: 88_000 }],
    [{ sku: "Mask", amount: 218_000 }, { sku: "Pillow", amount: 838_000 }],
    [{ sku: "Pillow", amount: 838_000 }],
    [{ sku: "Plug", amount: 0 }],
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
