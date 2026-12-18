import { describe, expect, it } from "vitest"

import type { Discount, ModelPrice } from "@/lib/shopee/insights/client"
import { basePrice, DEFAULT_FLASH, noLongerIn, planItems, slotsToBook, stalePrices, type FlashItem, type Slot } from "./flash-sales"
import type { OfferModel } from "./offers"

const plain = (text: string | null) => text?.replace(/ /g, " ") ?? null
const NOW = new Date("2026-12-18T07:00:00Z")
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000)
const slot = (startIn: number, length = 6, timeslotId = 1): Slot => ({ timeslotId, start: hours(startIn), end: hours(startIn + length) })

const EARPLUG = 307549315765
const APRICOT = 292953005422
const BLUE = 292953005431
const PILLOW = 435804255043

const model = (extra: Partial<OfferModel> = {}): OfferModel => ({
  itemId: 40426532493,
  modelId: EARPLUG,
  sku: "Calmi-001",
  name: "CalmiCloud Earplug White",
  isKit: false,
  parts: [],
  packs: 1,
  price: 88_000,
  cost: 10_500,
  stock: 187,
  safe: { withAds: 46_000, asExtra: 14_000 },
  ...extra,
})
const price = (extra: Partial<ModelPrice> = {}): ModelPrice => ({ itemId: 40426532493, modelId: EARPLUG, originalPrice: 108_000, currentPrice: 88_000, stock: 187, ...extra })
const promo = (extra: Partial<Discount> = {}): Discount => ({
  discountId: 1,
  name: "promo calmi",
  startAt: hours(-500),
  endAt: hours(3000),
  prices: [{ itemId: 40426532493, modelId: EARPLUG, price: 88_000 }],
  ...extra,
})
const plan = (extra: Partial<Parameters<typeof planItems>[0]> = {}) =>
  planItems({ models: [model()], prices: [price()], discounts: [promo()], settings: { ...DEFAULT_FLASH, modelIds: [EARPLUG] }, minDiscountPercent: 5, slot: slot(2), ...extra })

describe("basePrice", () => {
  it("is the discount price during the slot, never the flash price Shopee shows now", () => {
    expect(basePrice(price({ currentPrice: 87_900 }), [promo()], slot(2))).toBe(88_000)
  })
  it("is the original price when no discount touches the slot", () => {
    expect(basePrice(price(), [promo({ endAt: hours(1) })], slot(2))).toBe(108_000)
    expect(basePrice(price(), [promo({ startAt: hours(8) })], slot(2))).toBe(108_000)
  })
  it("takes the lowest of discounts that touch the slot", () => {
    const second = promo({ discountId: 2, startAt: hours(5), prices: [{ itemId: 40426532493, modelId: EARPLUG, price: 79_000 }] })
    expect(basePrice(price(), [promo(), second], slot(2))).toBe(79_000)
  })
})

describe("planItems", () => {
  it("puts each chosen option in at Rp100 below its price, 1 in stock", () => {
    expect(plan()).toEqual([
      { itemId: 40426532493, modelId: EARPLUG, label: "CalmiCloud Earplug White", basePrice: 88_000, flashPrice: 87_900, stock: 1, result: "on", reason: null, left: null },
    ])
  })

  it("takes all four single options by default", () => {
    const models = [
      model(),
      model({ itemId: 55952823103, modelId: APRICOT, name: "LumiCloud Eyemask Apricot", cost: 64_000, safe: { withAds: 150_000, asExtra: 87_000 } }),
      model({ itemId: 55952823103, modelId: BLUE, name: "LumiCloud Eyemask Blue", cost: 64_000, safe: { withAds: 153_000, asExtra: 90_000 } }),
      model({ itemId: 25697801158, modelId: PILLOW, name: "CerviCloud Pillow", cost: 192_000, safe: { withAds: 509_000, asExtra: 358_000 } }),
      model({ modelId: 335804149707, name: "CalmiCloud Earplug White, pack of 2", packs: 2 }),
    ]
    const prices = [
      price(),
      price({ itemId: 55952823103, modelId: APRICOT, originalPrice: 289_000, stock: 103 }),
      price({ itemId: 55952823103, modelId: BLUE, originalPrice: 289_000, stock: 39 }),
      price({ itemId: 25697801158, modelId: PILLOW, originalPrice: 1_399_000, stock: 85 }),
    ]
    const discounts = [
      promo(),
      promo({ discountId: 2, prices: [APRICOT, BLUE].map((modelId) => ({ itemId: 55952823103, modelId, price: 218_000 })) }),
      promo({ discountId: 3, prices: [{ itemId: 25697801158, modelId: PILLOW, price: 838_000 }] }),
    ]
    const items = planItems({ models, prices, discounts, settings: DEFAULT_FLASH, minDiscountPercent: 5, slot: slot(2) })
    expect(items.map(({ modelId, flashPrice, result }) => [modelId, flashPrice, result])).toEqual([
      [EARPLUG, 87_900, "on"],
      [APRICOT, 217_900, "on"],
      [BLUE, 217_900, "on"],
      [PILLOW, 837_900, "on"],
    ])
  })

  it.each([
    ["no stock", { prices: [price({ stock: 0 })] }, "No stock on Shopee."],
    ["an unknown cost", { models: [model({ cost: null, safe: { withAds: null, asExtra: null } })] }, "The product cost is missing, so it could lose money."],
    ["a price below the safe one", { models: [model({ safe: { withAds: 90_000, asExtra: 40_000 } })] }, "Below its lowest safe price of Rp 90.000."],
    ["no discount, so too little off for Shopee", { discounts: [] }, "No discount promotion runs, so Rp 100 off is less than Shopee's 5%."],
    ["a kit or a pack", { models: [model({ packs: 2 })] }, "Only single products go in."],
    ["an option that is gone", { models: [], prices: [] }, "Not on Shopee any more."],
  ])("leaves out %s", (_, change, reason) => {
    const [item] = plan(change)
    expect(item.result).toBe("left_out")
    expect(plain(item.reason)).toBe(reason)
  })

  it("uses the safe price without ads when the ad cost is not known", () => {
    expect(plan({ models: [model({ safe: { withAds: null, asExtra: 14_000 } })] })[0].result).toBe("on")
  })

  it("names an option that is gone by its number", () => {
    expect(plan({ models: [], prices: [] })[0].label).toBe(`Option ${EARPLUG}`)
  })
})

describe("slotsToBook", () => {
  const slots = [slot(9 / 60, 6, 1), slot(11 / 60, 6, 2), slot(20, 6, 3), slot(37, 6, 4), slot(30, 6, 5)]
  it("takes slots that start between 10 minutes and 36 hours from now, not booked yet", () => {
    const known = [{ timeslotId: 5, state: "booked" }]
    expect(slotsToBook(slots, known, NOW).map((s) => s.timeslotId)).toEqual([2, 3])
  })
  it("tries again after a refusal, but never while one may be on its way", () => {
    expect(slotsToBook(slots, [{ timeslotId: 3, state: "failed" }], NOW).map((s) => s.timeslotId)).toEqual([2, 3, 5])
    expect(slotsToBook(slots, [{ timeslotId: 3, state: "booking" }], NOW).map((s) => s.timeslotId)).toEqual([2, 5])
  })
})

describe("stalePrices and noLongerIn", () => {
  const item = (extra: Partial<FlashItem> = {}): FlashItem => ({
    itemId: 40426532493, modelId: EARPLUG, label: "Earplug", basePrice: 88_000, flashPrice: 87_900, stock: 1, result: "on", reason: null, left: null, ...extra,
  })
  it("finds an option whose price without the flash sale changed", () => {
    expect(stalePrices([item()], [item({ basePrice: 79_000, flashPrice: 78_900 })])).toEqual([item()])
  })
  it("does not count an option that may no longer go in as a price change", () => {
    expect(stalePrices([item()], [item({ result: "left_out", reason: "No stock on Shopee." })])).toEqual([])
  })
  it("finds an option that may no longer go in, with the reason", () => {
    expect(noLongerIn([item()], [item({ result: "left_out", reason: "No stock on Shopee." })])).toEqual([{ item: item(), reason: "No stock on Shopee." }])
    expect(noLongerIn([item()], [])).toEqual([{ item: item(), reason: "It was taken out of daily flash sales." }])
    expect(noLongerIn([item()], [item({ basePrice: 79_000, flashPrice: 78_900 })])).toEqual([])
  })
  it("leaves unchanged options and those that are not on", () => {
    expect(stalePrices([item()], [item()])).toEqual([])
    expect(stalePrices([item({ result: "refused" })], [item({ basePrice: 79_000, flashPrice: 78_900 })])).toEqual([])
  })
})
