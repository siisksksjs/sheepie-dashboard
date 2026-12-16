import { describe, expect, it } from "vitest"

import { firstDraft, fromJakartaInput, parseRupiah, toJakartaInput } from "./extras-form"

const NOW = new Date("2026-12-16T07:00:00Z")

describe("form values", () => {
  it("reads a typed or pasted price", () => {
    expect(parseRupiah("179000")).toBe(179_000)
    expect(parseRupiah("Rp 179.000")).toBe(179_000)
    expect(parseRupiah("")).toBe(0)
  })
  it("treats a picked time as Jakarta time, wherever the browser is", () => {
    expect(fromJakartaInput("2026-12-30T23:59")).toBe("2026-12-30T16:59:00.000Z")
    expect(fromJakartaInput("")).toBe("")
    expect(toJakartaInput("2026-12-30T16:59:00.000Z")).toBe("2026-12-30T23:59")
  })
})

describe("firstDraft", () => {
  const catalog = {
    listings: [{ itemId: 10, label: "Pillow", price: 838_000 }],
    options: [{ itemId: 20, modelId: 2, label: "Apricot", listing: "Eyemask", isKit: false, packs: 1, price: 218_000, cost: 62_000, lowest: 87_000, counted: 153 }],
  }
  it("starts empty, for two weeks, as soon as possible", () => {
    expect(firstDraft("id", null, catalog, NOW)).toEqual({
      id: "id", name: "Extras 16 Dec", mainItemIds: [], extras: [], perOrder: 1, startAt: null, endAt: "2026-12-30T16:59:00.000Z",
    })
  })
  it("copies an offer without what is no longer on sale, and with new dates", () => {
    const copy = { name: "Old one", mainItemIds: [10, 99], extras: [{ itemId: 20, modelId: 2, price: 179_000 }, { itemId: 20, modelId: 9, price: 1 }], perOrder: 3 }
    expect(firstDraft("id", copy, catalog, NOW)).toEqual({
      id: "id", name: "Old one", mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000 }], perOrder: 3, startAt: null, endAt: "2026-12-30T16:59:00.000Z",
    })
  })
})
