import { describe, expect, it } from "vitest"

import type { ExtrasCatalog } from "./extras"
import { firstVoucher, freeCode, voucherFrom } from "./vouchers-form"

const NOW = new Date("2026-12-16T18:00:00Z") // 17 December in Jakarta
const catalog: ExtrasCatalog = {
  feeRate: 0.28, packagingCost: 0, options: [],
  listings: [{ itemId: 20, label: "Mask", price: 218_000, hasUnlinked: false }, { itemId: 30, label: "Plug", price: 88_000, hasUnlinked: false }],
}
const suggestion = { wholeShop: false, itemIds: [30, 20], percent: null, amount: 15_000, minSpend: 300_000 }
const saved = { id: "v1", name: "Live deal", items: [{ itemId: 20 }, { itemId: 99 }], percent: 5, amount: 20_000, minSpend: 300_000, shown: "live" as const, quantity: 50 }

describe("freeCode", () => {
  it("uses the day, and a letter when that is taken", () => {
    expect(freeCode("2026-12-17", [])).toBe("1712")
    expect(freeCode("2026-12-17", ["SHEE1712", "1712A"])).toBe("1712B")
  })
})

describe("voucherFrom", () => {
  it("starts from the suggestion, an older voucher or nothing", () => {
    expect(voucherFrom("suggestion", suggestion, [])).toEqual(suggestion)
    expect(voucherFrom("v1", null, [saved])).toEqual({
      name: "Live deal", wholeShop: false, itemIds: [20, 99], percent: 5, amount: 20_000, minSpend: 300_000, shown: "live", quantity: 50,
    })
    expect(voucherFrom("v1", null, [{ ...saved, items: null }])).toMatchObject({ wholeShop: true, itemIds: [] })
    expect(voucherFrom("other", suggestion, [saved])).toBeNull()
    expect(voucherFrom(undefined, suggestion, [saved])).toBeNull()
  })
})

describe("firstVoucher", () => {
  it("is empty apart from sensible defaults", () => {
    expect(firstVoucher("id", null, catalog, [], NOW)).toEqual({
      id: "id", name: "Voucher 17 Dec", code: "1712", wholeShop: false, itemIds: [], shown: "everyone", percent: null, amount: 0, minSpend: 0, quantity: 100,
      startAt: null, endAt: "2026-12-31T16:59:00.000Z",
    })
  })

  it("copies an older voucher with a new code, without products that are gone", () => {
    expect(firstVoucher("id", voucherFrom("v1", null, [saved]), catalog, ["SHEE1712"], NOW)).toMatchObject({
      name: "Live deal", code: "1712A", itemIds: [20], percent: 5, shown: "live", quantity: 50,
    })
  })
})
