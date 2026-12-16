import { describe, expect, it } from "vitest"

import { adCostPerOrder, checkOffers, safePrices, type OfferDiscount, type OfferModel } from "./offers"

/** Rupiah amounts hold a non-breaking space. */
const plain = (text: string) => text.replace(/\u00a0/g, " ")
const NOW = new Date("2026-12-16T01:00:00Z")

const model = (extra: Partial<OfferModel> = {}): OfferModel => ({
  itemId: 10,
  modelId: 1,
  sku: "Lumi-001",
  name: "LumiCloud Eyemask Blue",
  isKit: false,
  packs: 1,
  price: 218_000,
  stock: 46,
  safe: { withAds: 153_000, asExtra: 90_000 },
  ...extra,
})
const discount = (extra: Partial<OfferDiscount> = {}): OfferDiscount => ({
  id: 5,
  name: "promo lumi",
  endAt: "2026-12-10T05:00:00Z",
  prices: [{ itemId: 10, modelId: 1, price: 200_000 }],
  ...extra,
})
const check = (input: Partial<Parameters<typeof checkOffers>[0]>) =>
  checkOffers({ models: [], discounts: [], stockBySku: new Map(), now: NOW, ...input })

describe("safePrices", () => {
  it("covers product cost and ad cost after a 28% fee, rounded up to Rp1,000", () => {
    expect(safePrices(64_308, 45_337)).toEqual({ withAds: 153_000, asExtra: 90_000 })
    expect(safePrices(257_720, 108_352)).toEqual({ withAds: 509_000, asExtra: 358_000 })
    expect(safePrices(10_000, 22_812)).toEqual({ withAds: 46_000, asExtra: 14_000 })
  })

  it("does not round up a price that is already exact", () => {
    expect(safePrices(72_000, 0)).toEqual({ withAds: 100_000, asExtra: 100_000 })
  })

  it("is unknown without a product cost, and only the ads price without an ad cost", () => {
    expect(safePrices(null, 45_000)).toEqual({ withAds: null, asExtra: null })
    expect(safePrices(0, 45_000)).toEqual({ withAds: null, asExtra: null })
    expect(safePrices(72_000, null)).toEqual({ withAds: null, asExtra: 100_000 })
  })
})

describe("adCostPerOrder", () => {
  it("shares spend over the orders ads brought, once there are 10", () => {
    expect(adCostPerOrder(450_000, 10)).toBe(45_000)
    expect(adCostPerOrder(450_000, 9)).toBeNull()
  })
})

describe("checkOffers", () => {
  it("finds nothing when all is well", () => {
    expect(check({ models: [model()], stockBySku: new Map([["Lumi-001", 60]]) })).toEqual([])
  })

  it("warns once per product when packs cost more than singles", () => {
    const found = check({
      models: [
        model(),
        model({ modelId: 2, packs: 2, price: 578_000 }),
        model({ modelId: 3, packs: 3, price: 867_000 }),
        model({ modelId: 4, packs: 4, price: 852_000 }),
      ],
    })
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kind: "pack_price", key: "pack_price:10:Lumi-001", quietHours: 168 })
    expect(plain(found[0].text)).toBe(
      "LumiCloud Eyemask Blue: packs cost more than buying singles. Pack of 2 is Rp 578.000, 2 singles are Rp 436.000. Pack of 3 is Rp 867.000, 3 singles are Rp 654.000."
    )
  })

  it("compares packs only with singles of the same product in the same listing", () => {
    const pack = model({ modelId: 2, packs: 2, price: 578_000 })
    expect(check({ models: [model({ itemId: 11 }), model({ sku: "Lumi-002", modelId: 9 }), pack] })).toEqual([])
    expect(check({ models: [model(), { ...pack, price: 436_000 }] })).toEqual([])
  })

  it("warns when a price is below the safe limit, and says when even an extra loses money", () => {
    const [withAds] = check({ models: [model({ price: 152_999 })] })
    expect(withAds).toMatchObject({ kind: "below_safe", key: "below_safe:10:1", quietHours: 168 })
    expect(plain(withAds.text)).toBe("LumiCloud Eyemask Blue sells for Rp 152.999. Below Rp 153.000, an order that came from an ad can lose money.")
    const [always] = check({ models: [model({ price: 89_999 })] })
    expect(plain(always.text)).toBe("LumiCloud Eyemask Blue sells for Rp 89.999. Below Rp 90.000, every order can lose money.")
    expect(check({ models: [model({ price: 153_000 })] })).toEqual([])
    expect(check({ models: [model({ price: 1_000, safe: { withAds: null, asExtra: null } })] })).toEqual([])
  })

  it("leaves options that are out of stock alone: nobody can buy them", () => {
    expect(check({ models: [model(), model({ modelId: 2, packs: 2, price: 578_000, stock: 0 })] })).toEqual([])
    expect(check({ models: [model({ price: 1_000, stock: 0 })] })).toEqual([])
  })

  it("warns when none are left here and Shopee still sells them, but not for kits or unknown stock", () => {
    const models = [model(), model({ modelId: 2, packs: 2, price: 400_000, stock: 3 }), model({ modelId: 3, sku: "Kit", isKit: true })]
    const [soldOut, ...others] = check({ models, stockBySku: new Map([["Lumi-001", 0], ["Kit", 0]]) })
    expect(others).toEqual([])
    expect(soldOut).toMatchObject({ kind: "sold_out", key: "sold_out:Lumi-001", quietHours: 72 })
    expect(soldOut.text).toBe("LumiCloud Eyemask Blue: the dashboard counts none left, but Shopee still sells it. Set its stock to 0 in Shopee.")
    expect(check({ models: [model()], stockBySku: new Map() })).toEqual([])
  })

  it("warns once when a discount ends within 3 days", () => {
    const ending = discount({ endAt: "2026-12-18T05:00:00Z" })
    const [found] = check({ models: [model()], discounts: [ending] })
    expect(found).toMatchObject({ kind: "discount_ending", key: "discount_ending:5:2026-12-18T05:00:00Z", quietHours: null })
    expect(found.text).toBe('The discount "promo lumi" ends on 18 Dec, 12:00. Extend it or make a new one to keep the prices.')
    expect(check({ models: [model()], discounts: [discount({ endAt: "2026-12-19T01:00:01Z" })] })).toEqual([])
    // Its products are no longer for sale.
    expect(check({ models: [], discounts: [ending] })).toEqual([])
  })

  it("warns once when a discount ended and prices went up, unless something replaced it", () => {
    const [found] = check({ models: [model()], discounts: [discount()] })
    expect(found).toMatchObject({ kind: "discount_ended", key: "discount_ended:5:2026-12-10T05:00:00Z", quietHours: null })
    expect(found.text).toBe('The discount "promo lumi" ended on 10 Dec, 12:00, and 1 price went up: LumiCloud Eyemask Blue.')
    expect(check({ models: [model({ price: 200_000 })], discounts: [discount()] })).toEqual([])
    expect(check({ models: [model()], discounts: [discount({ endAt: "2026-12-02T00:59:59Z" })] })).toEqual([])
  })
})
