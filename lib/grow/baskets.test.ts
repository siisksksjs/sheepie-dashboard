import { describe, expect, it } from "vitest"

import { worstOrder, type Good } from "./baskets"

const SHOP = { feeRate: 0.28, packagingCost: 0 }
const PLUG: Good = { label: "Plug", price: 88_000, cost: 10_000, withAds: null }
const MASK: Good = { label: "Mask", price: 218_000, cost: 62_000, withAds: 130_000 }

describe("worstOrder", () => {
  it("takes the fee from what is paid after the discount", () => {
    // (306,000 - 15,000) x 0.72 - 72,000. Four plugs would leave more.
    expect(worstOrder({ goods: [PLUG, MASK], minSpend: 300_000, discount: () => 15_000 }, SHOP)).toMatchObject({
      basket: "1 x Mask and 1 x Plug",
      left: 137_520,
    })
  })

  it("gives the discount of the basket's own total", () => {
    const tenth = (spend: number) => spend * 0.1
    expect(worstOrder({ goods: [MASK], minSpend: 300_000, discount: tenth }, SHOP)!.left).toBe(Math.round(436_000 * 0.9 * 0.72 - 124_000))
  })

  it("looks past the lowest spend when the discount still grows there", () => {
    // Half off loses 10,000 on each, so ten lose more than one.
    const thin: Good = { label: "Thin", price: 100_000, cost: 46_000, withAds: null }
    const half = (spend: number) => Math.min(spend * 0.5, 500_000)
    expect(worstOrder({ goods: [thin], minSpend: 100_000, discount: half, growsUntil: 1_000_000 }, SHOP)).toMatchObject({
      basket: "10 x Thin",
      left: -100_000,
    })
  })

  it("counts a gift and the ad that brought the order", () => {
    const order = worstOrder({ goods: [MASK], minSpend: 200_000, gift: 10_000, discount: () => 10_000 }, SHOP)!
    expect(order.left).toBe(Math.round(208_000 * 0.72) - 72_000)
    expect(order.withAd).toEqual({ basket: "1 x Mask", left: order.left - Math.round(130_000 * 0.72 - 62_000) })
  })

  it("does not guess", () => {
    expect(worstOrder({ goods: [], minSpend: 1 }, SHOP)).toBeNull()
    expect(worstOrder({ goods: [{ ...PLUG, cost: null }], minSpend: 1 }, SHOP)).toBeNull()
    expect(worstOrder({ goods: [PLUG], minSpend: 0 }, SHOP)).toBeNull()
    expect(worstOrder({ goods: [PLUG], minSpend: 20_000_001 }, SHOP)).toBeNull()
  })
})
