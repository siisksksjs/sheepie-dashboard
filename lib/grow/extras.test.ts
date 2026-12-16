import { describe, expect, it } from "vitest"

import {
  checkDraft, extraProfit, offerStatus, parseDraft, resolveStart, smallestOrder, suggestGift, suggestOffer, summarizeExtras,
  type Draft, type ExtrasCatalog, type OpenOffer,
} from "./extras"

const NOW = new Date("2026-12-16T07:00:00Z")
const MASK = { itemId: 20, modelId: 2, label: "Eyemask Apricot", listing: "Eyemask", isKit: false, packs: 1, price: 218_000, cost: 62_000, lowest: 87_000, withAds: null, counted: 153 }
const CALMI = { ...MASK, itemId: 30, modelId: 5, label: "Calmi", listing: "Calmi", price: 108_000, cost: 10_000, lowest: 14_000, counted: 40 }
const catalog: ExtrasCatalog = {
  feeRate: 0.28,
  packagingCost: 0,
  listings: [{ itemId: 10, label: "Pillow", price: 838_000, hasUnlinked: false }, { itemId: 20, label: "Eyemask", price: 218_000, hasUnlinked: false }],
  options: [
    { itemId: 10, modelId: 1, label: "Pillow", listing: "Pillow", isKit: false, packs: 1, price: 838_000, cost: 257_720, lowest: 358_000, withAds: 500_000, counted: 78 },
    MASK,
    { ...MASK, modelId: 3, label: "Eyemask Blue", counted: 60 },
    { ...MASK, modelId: 4, label: "No cost", cost: null, lowest: null },
  ],
}
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "6d3f1f0e-6c8a-4f0a-9d55-0d5d4c3b2a10",
  name: "Pillow + eye mask",
  mainItemIds: [10],
  extras: [{ itemId: 20, modelId: 2, price: 179_000 }],
  perOrder: 1,
  minSpend: null,
  startAt: null,
  endAt: "2026-12-30T16:59:00.000Z",
  ...extra,
})
const gift = (extra: Partial<Draft> = {}) => draft({ extras: [{ itemId: 20, modelId: 2, price: 0 }], minSpend: 800_000, ...extra })
const check = (extra: Partial<Draft> = {}, open: OpenOffer[] = []) => checkDraft(draft(extra), catalog, open, NOW)

describe("checkDraft", () => {
  it("accepts a good offer", () => expect(check()).toEqual([]))

  it.each<[string, Partial<Draft>, RegExp]>([
    ["no name", { name: "  " }, /name/i],
    ["a name Shopee refuses", { name: "x".repeat(26) }, /25/],
    ["no main product", { mainItemIds: [] }, /main product/i],
    ["a main product that is not on sale", { mainItemIds: [99] }, /not on sale/],
    ["no extra", { extras: [] }, /extra/i],
    ["an extra that is not on sale", { extras: [{ itemId: 20, modelId: 99, price: 179_000 }] }, /not on sale/],
    ["the same listing on both sides", { mainItemIds: [10, 20] }, /main product and an extra/],
    ["the same extra twice", { extras: [{ itemId: 20, modelId: 2, price: 179_000 }, { itemId: 20, modelId: 2, price: 170_000 }] }, /twice/],
    ["a price below the limit", { extras: [{ itemId: 20, modelId: 2, price: 86_999 }] }, /87\.000/],
    ["no price", { extras: [{ itemId: 20, modelId: 2, price: 0 }] }, /price/],
    ["a price with cents", { extras: [{ itemId: 20, modelId: 2, price: 179_000.5 }] }, /whole/],
    ["a price that is no discount", { extras: [{ itemId: 20, modelId: 2, price: 218_000 }] }, /218\.000/],
    ["an unknown cost", { extras: [{ itemId: 20, modelId: 4, price: 179_000 }] }, /cost/],
    ["too many per order", { perOrder: 101 }, /1 to 100/],
    ["a start within the hour", { startAt: "2026-12-16T07:59:00.000Z" }, /hour/],
    ["an end before the start", { startAt: "2026-12-20T00:00:00.000Z", endAt: "2026-12-20T00:30:00.000Z" }, /end/i],
    ["an end too soon to start at all", { endAt: "2026-12-16T08:30:00.000Z" }, /end/i],
    ["longer than 6 months", { endAt: "2027-07-01T00:00:00.000Z" }, /6 months/],
  ])("refuses %s", (_what, extra, message) => {
    const errors = check(extra)
    expect(errors).toHaveLength(1)
    expect(errors[0].replace(/ /g, " ")).toMatch(message)
  })

  it("refuses a listing that another offer uses at the same time", () => {
    const other = { name: "Old offer", itemIds: [20], startAt: "2026-12-01T00:00:00Z", endAt: "2026-12-20T00:00:00Z" }
    expect(check({}, [other])[0]).toMatch(/Eyemask is already in "Old offer" until 20 Dec/)
    expect(check({ startAt: "2026-12-20T01:00:00.000Z" }, [other])).toEqual([])
    expect(check({}, [{ ...other, itemIds: [30] }])).toEqual([])
  })
})

describe("checkDraft for a gift", () => {
  const checkGift = (extra: Partial<Draft> = {}) => checkDraft(gift(extra), catalog, [], NOW)

  it("accepts a good gift deal", () => expect(checkGift()).toEqual([]))

  it.each<[string, Partial<Draft>, RegExp]>([
    ["no gift", { extras: [] }, /gift/],
    ["the same gift twice", { extras: [{ itemId: 20, modelId: 2, price: 0 }, { itemId: 20, modelId: 2, price: 0 }] }, /gift is in the list twice/],
    ["a gift with a price", { extras: [{ itemId: 20, modelId: 2, price: 1_000 }] }, /free/],
    ["a gift without a known cost", { extras: [{ itemId: 20, modelId: 4, price: 0 }] }, /cost/],
    ["a gift that is also the main product", { extras: [{ itemId: 10, modelId: 1, price: 0 }] }, /main product and a gift/],
    ["no lowest spend", { minSpend: 0 }, /lowest spend/],
    ["a lowest spend with cents", { minSpend: 800_000.5 }, /lowest spend/],
    ["more than one gift per order", { perOrder: 2 }, /one gift/],
    ["a lowest spend with zeros too many", { minSpend: 80_000_000 }, /20\.000\.000/],
    ["a main product with a cost missing", { mainItemIds: [20], extras: [{ itemId: 10, modelId: 1, price: 0 }] }, /No cost has no product cost/],
  ])("refuses %s", (_what, extra, message) => {
    const errors = checkGift(extra)
    expect(errors).toHaveLength(1)
    expect(errors[0].replace(/\u00a0/g, " ")).toMatch(message)
  })

  it("refuses a main product with options that nobody linked", () => {
    const unlinked = { ...catalog, listings: catalog.listings.map((listing) => ({ ...listing, hasUnlinked: true })) }
    expect(checkDraft(gift(), unlinked, [], NOW)[0]).toMatch(/not linked/)
  })

  it("shows a loss before the dates are picked", () => {
    const dear = { ...catalog, options: catalog.options.map((option) => (option.itemId === 20 ? { ...option, cost: 400_000 } : option)) }
    const errors = checkDraft(gift({ startAt: "", endAt: "" }), dear, [{ name: "Other", itemIds: [10], startAt: NOW.toISOString(), endAt: "2026-12-20T00:00:00Z" }], NOW)
    expect(errors).toEqual([expect.stringMatching(/loses money/), "Pick the dates."])
  })

  it("refuses a gift that costs more than the smallest order earns", () => {
    const dear = { ...catalog, options: catalog.options.map((option) => (option.itemId === 20 ? { ...option, cost: 400_000 } : option)) }
    expect(checkDraft(gift(), dear, [], NOW)[0]).toMatch(/loses money/)
    // Two pillows pay for it.
    expect(checkDraft(gift({ minSpend: 1_600_000 }), dear, [], NOW)).toEqual([])
  })

  it("does not let an extra go out for free", () => {
    expect(check({ extras: [{ itemId: 20, modelId: 2, price: 0 }] })[0]).toMatch(/price/)
  })
})

describe("smallestOrder", () => {
  const SINGLE = { ...CALMI, itemId: 10, modelId: 1, label: "Single", price: 108_000, cost: 40_000 }
  const PACK = { ...SINGLE, modelId: 2, label: "Pack of 4", packs: 4, price: 400_000, cost: 160_000 }
  const withOptions = (...options: ExtrasCatalog["options"]) => ({ ...catalog, options: [...options, MASK] })

  it("finds the order that only just gets the gift, before and after ads", () => {
    // 838,000 x 0.72 - 257,720 - 62,000. An ad costs 500,000 x 0.72 - 257,720.
    expect(smallestOrder(gift(), catalog)).toEqual({ basket: "1 x Pillow", left: 283_640, withAd: { basket: "1 x Pillow", left: 181_360 } })
    expect(smallestOrder(gift({ minSpend: 838_001 }), catalog)).toMatchObject({ basket: "2 x Pillow", left: 2 * 345_640 - 62_000 })
  })

  it("also looks at mixed baskets", () => {
    // 5 singles leave 126,800; this one leaves less.
    expect(smallestOrder(gift({ minSpend: 500_000 }), withOptions(SINGLE, PACK))).toEqual({ basket: "1 x Pack of 4 and 1 x Single", left: 165_760 - 62_000, withAd: null })
  })

  it("counts packaging once, also when the ad cost comes from a price that covers it", () => {
    const packed = { ...catalog, packagingCost: 10_000 }
    // The ad price of 500,000 now pays for 10,000 of packaging, so the ad itself is 10,000 cheaper.
    expect(smallestOrder(gift(), packed)).toEqual({ basket: "1 x Pillow", left: 273_640, withAd: { basket: "1 x Pillow", left: 181_360 } })
  })

  it("looks for the worst ad order by itself", () => {
    const mask = { ...MASK, itemId: 10, modelId: 8, label: "Cheap", price: 450_000, cost: 250_000, withAds: null }
    const pillow = { ...MASK, itemId: 10, modelId: 9, label: "Advertised", price: 838_000, cost: 520_000, withAds: 931_000 }
    const order = smallestOrder(gift({ minSpend: 400_000 }), withOptions(mask, pillow))!
    expect(order.basket).toBe("1 x Cheap")
    expect(order.withAd!.basket).toBe("1 x Advertised")
    expect(order.withAd!.left).toBeLessThan(0)
  })

  it("takes the dearest gift", () => {
    const both = [{ itemId: 30, modelId: 5, price: 0 }, { itemId: 20, modelId: 2, price: 0 }]
    expect(smallestOrder(gift({ extras: both }), { ...catalog, options: [...catalog.options, CALMI] })!.left).toBe(283_640)
  })

  it("does not guess without a cost, a gift or a lowest spend", () => {
    expect(smallestOrder(gift({ minSpend: 0 }), catalog)).toBeNull()
    expect(smallestOrder(gift({ extras: [] }), catalog)).toBeNull()
    expect(smallestOrder(gift({ extras: [{ itemId: 20, modelId: 4, price: 0 }] }), catalog)).toBeNull()
    expect(smallestOrder(gift({ mainItemIds: [20], extras: [{ itemId: 30, modelId: 5, price: 0 }] }), { ...catalog, options: [...catalog.options, CALMI] })).toBeNull()
  })
})

describe("suggestGift", () => {
  const withCalmi = { ...catalog, listings: [...catalog.listings, { itemId: 30, label: "Calmi", price: 108_000, hasUnlinked: false }], options: [...catalog.options, CALMI] }

  it("gives the cheapest product with the dearest one, just under its price", () => {
    expect(suggestGift(withCalmi, new Set())).toEqual({ mainItemIds: [10], extras: [{ itemId: 30, modelId: 5, price: 0 }], minSpend: 800_000 })
  })

  it("suggests nothing while the dearest product is in another offer, and no gift that is", () => {
    expect(suggestGift(withCalmi, new Set([10]))).toBeNull()
    expect(suggestGift(withCalmi, new Set([30]))?.extras[0].itemId).toBe(20)
  })

  it("suggests nothing that is nearly gone or loses money", () => {
    const only = (extra: Partial<(typeof catalog.options)[number]>) => suggestGift({ ...withCalmi, options: [catalog.options[0], { ...CALMI, ...extra }] }, new Set())
    expect(only({ counted: 19 })).toBeNull()
    expect(only({ cost: null })).toBeNull()
    expect(only({ cost: 400_000 })).toBeNull()
  })
})

describe("parseDraft", () => {
  it("takes exactly what the form sends", () => {
    expect(parseDraft({ ...draft(), name: " Pillow + eye mask ", more: 1 })).toEqual(draft())
    expect(parseDraft(gift())).toEqual(gift())
  })
  it.each([
    null, {}, { ...draft(), id: "x" }, { ...draft(), extras: "all" }, { ...draft(), endAt: "soon" },
    { ...draft(), mainItemIds: ["10"] }, { ...draft(), extras: [{ itemId: 20, modelId: 2, price: "179000" }] }, { ...draft(), perOrder: 1.5 },
    { ...draft(), minSpend: "800000" }, { ...draft(), minSpend: undefined },
  ])("refuses %j", (input) => expect(parseDraft(input)).toBeNull())
})

describe("money and time", () => {
  it("counts what an extra leaves after the fee and its cost", () => {
    expect(extraProfit(179_000, 62_000, 0.28)).toBe(66_880)
  })
  it("starts a little over an hour from now when no start is picked", () => {
    expect(resolveStart(null, NOW).toISOString()).toBe("2026-12-16T08:05:00.000Z")
    expect(resolveStart("2026-12-20T00:00:00.000Z", NOW).toISOString()).toBe("2026-12-20T00:00:00.000Z")
  })
  it("names where an offer is", () => {
    const status = (state: "sending" | "live" | "stopped" | "failed" | "unclear", startAt: string, endAt: string, createdAt = NOW.toISOString()) =>
      offerStatus({ state, startAt, endAt, createdAt }, NOW)
    expect(status("live", "2026-12-16T08:00:00Z", "2026-12-20T00:00:00Z")).toBe("scheduled")
    expect(status("live", "2026-12-16T06:00:00Z", "2026-12-20T00:00:00Z")).toBe("running")
    expect(status("live", "2026-12-01T06:00:00Z", "2026-12-16T07:00:00Z")).toBe("ended")
    expect(status("stopped", "2026-12-01T06:00:00Z", "2026-12-20T00:00:00Z")).toBe("stopped")
    expect(status("sending", "2026-12-16T08:00:00Z", "2026-12-20T00:00:00Z")).toBe("sending")
    // The request was cut off, so nobody knows what Shopee has.
    expect(status("sending", "2026-12-16T08:00:00Z", "2026-12-20T00:00:00Z", "2026-12-16T06:54:00Z")).toBe("unclear")
  })
})

describe("suggestOffer", () => {
  it("pairs the dearest listing with the single product there is most of", () => {
    expect(suggestOffer(catalog)).toEqual({ mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000 }] })
  })
  it("never suggests below the safe price, a kit, or something nearly gone", () => {
    const only = (extra: Partial<(typeof catalog.options)[number]>) =>
      suggestOffer({ ...catalog, options: [{ ...MASK, ...extra }] })
    expect(only({ lowest: 200_000 })?.extras[0].price).toBe(200_000)
    expect(only({ lowest: 218_000 })).toBeNull()
    expect(only({ isKit: true })).toBeNull()
    expect(only({ packs: 2 })).toBeNull()
    expect(only({ counted: 19 })).toBeNull()
    expect(only({ counted: null })).toBeNull()
  })
})

describe("summarizeExtras", () => {
  const extras = [{ itemId: 20, modelId: 2, cost: 62_000 }]
  const orders = new Map([
    ["a", { counts: true, feeShare: 0.23 }],
    ["b", { counts: true, feeShare: null }],
    ["c", { counts: true, feeShare: 0.2 }],
    ["d", { counts: false, feeShare: 0.2 }],
  ])
  const line = (orderId: string, isExtra: boolean, quantity = 1) =>
    ({ orderId, itemId: isExtra ? 20 : 10, modelId: isExtra ? 2 : 1, isExtra, quantity, price: isExtra ? 179_000 : 838_000 })

  it("counts only the orders that spent enough for the gift", () => {
    const small = { ...line("b", false), price: 218_000 }
    const given = { ...line("a", true), price: 0 }
    expect(summarizeExtras(extras, [line("a", false), given, small], orders, 0.28, 800_000)).toMatchObject({ mainOrders: 1, takenOrders: 1 })
    expect(summarizeExtras(extras, [{ ...small, quantity: 4 }], orders, 0.28, 800_000)).toMatchObject({ mainOrders: 1, takenOrders: 0 })
  })

  it("counts a gift as what it costs", () => {
    const given = { ...line("a", true), price: 0 }
    expect(summarizeExtras(extras, [line("a", false), given, line("b", false)], orders, 0.28)).toEqual({ mainOrders: 2, takenOrders: 1, units: 1, profit: -62_000 })
  })

  it("counts orders once, uses each order's own fee, and skips cancelled ones", () => {
    const lines = [line("a", false), line("a", true), line("b", false), line("b", true, 2), line("c", false), line("d", false), line("d", true), line("gone", true)]
    expect(summarizeExtras(extras, lines, orders, 0.28)).toEqual({
      mainOrders: 3,
      takenOrders: 2,
      units: 3,
      // 179,000 x 0.77 - 62,000, and twice 179,000 x 0.72 - 62,000
      profit: 75_830 + 2 * 66_880,
    })
  })
})
