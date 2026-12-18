import { describe, expect, it } from "vitest"

import { firstDraft, firstGift, fromJakartaInput, parseRupiah, parseWhole, startFrom, toJakartaInput } from "./extras-form"

const NOW = new Date("2026-12-16T07:00:00Z")

describe("form values", () => {
  it("reads a typed or pasted price", () => {
    expect(parseRupiah("179000")).toBe(179_000)
    expect(parseRupiah("Rp 179.000")).toBe(179_000)
    expect(parseRupiah("")).toBe(0)
  })
  it("reads a whole number, and never turns a decimal into a bigger one", () => {
    expect(parseWhole("75")).toBe(75)
    expect(parseWhole(" 1.000 ")).toBe(1000)
    expect(parseWhole("1,000")).toBe(1000)
    expect(parseWhole("")).toBe(0)
    for (const text of ["7,5", "7.5", "7.50", "12.5%", "abc"]) expect(parseWhole(text)).toBeNaN()
  })
  it("treats a picked time as Jakarta time, wherever the browser is", () => {
    expect(fromJakartaInput("2026-12-30T23:59")).toBe("2026-12-30T16:59:00.000Z")
    expect(fromJakartaInput("")).toBe("")
    expect(toJakartaInput("2026-12-30T16:59:00.000Z")).toBe("2026-12-30T23:59")
  })
})

describe("firstDraft", () => {
  const catalog = {
    feeRate: 0.28,
    packagingCost: 0,
    listings: [{ itemId: 10, label: "Pillow", price: 838_000, hasUnlinked: false }],
    options: [{ itemId: 20, modelId: 2, label: "Apricot", listing: "Eyemask", isKit: false, packs: 1, price: 218_000, cost: 62_000, lowest: 87_000, withAds: null, counted: 153 }],
  }
  it("starts empty, for two weeks, as soon as possible", () => {
    expect(firstDraft("id", null, catalog, NOW)).toEqual({
      id: "id", name: "Extras 16 Dec", mainItemIds: [], extras: [], perOrder: 1, minSpend: null, startAt: null, endAt: "2026-12-30T16:59:00.000Z",
    })
  })
  it("copies an offer without what is no longer on sale, and with new dates", () => {
    const copy = { name: "Old one", mainItemIds: [10, 99], extras: [{ itemId: 20, modelId: 2, price: 179_000 }, { itemId: 20, modelId: 9, price: 1 }], perOrder: 3 }
    expect(firstDraft("id", copy, catalog, NOW)).toEqual({
      id: "id", name: "Old one", mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000 }], perOrder: 3, minSpend: null, startAt: null, endAt: "2026-12-30T16:59:00.000Z",
    })
  })
  it("starts a gift deal without dates, because it is for one moment", () => {
    expect(firstGift("id", null, catalog, NOW)).toEqual({
      id: "id", name: "Gift 16 Dec", mainItemIds: [], extras: [], perOrder: 1, minSpend: 0, startAt: "", endAt: "",
    })
  })
  it("copies between gifts and extras without mixing them up", () => {
    const gift = { name: "Buy pillow", mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 0 }], perOrder: 1, minSpend: 800_000 }
    const extra = { ...gift, extras: [{ itemId: 20, modelId: 2, price: 179_000 }], perOrder: 3, minSpend: null }
    expect(firstGift("id", gift, catalog, NOW)).toMatchObject({ name: "Buy pillow", extras: [{ price: 0 }], minSpend: 800_000 })
    expect(firstGift("id", extra, catalog, NOW)).toMatchObject({ extras: [{ price: 0 }], perOrder: 1, minSpend: 0 })
    expect(firstDraft("id", gift, catalog, NOW)).toMatchObject({ extras: [{ price: 0 }], minSpend: null })
  })
})

describe("startFrom", () => {
  const suggestion = { mainItemIds: [10], extras: [] }
  const old = { id: "o1", name: "Old", perOrder: 1, minSpend: 800_000, extras: [{ itemId: 20, modelId: 2, price: 0 }], mainItems: [{ itemId: 10 }] }
  it("takes the suggestion, an older offer, or nothing", () => {
    expect(startFrom("suggestion", suggestion, [old])).toBe(suggestion)
    expect(startFrom("o1", suggestion, [old])).toEqual({ name: "Old", perOrder: 1, minSpend: 800_000, extras: old.extras, mainItemIds: [10] })
    expect(startFrom("gone", suggestion, [old])).toBeNull()
    expect(startFrom(undefined, suggestion, [old])).toBeNull()
  })
})
