import { describe, expect, it } from "vitest"

import { checkRoas } from "./roas"

const product = { sales: 100_000, fees: 20_000, cost: 30_000, costComplete: true }

describe("checkRoas", () => {
  it("breaks even where sales from ads leave just enough to pay for them", () => {
    // Half of each sale is left after fees and product cost, so ads must bring in twice what they cost.
    expect(checkRoas({ spend: 10_000, sales: 55_000, clicks: 100 }, product)).toEqual({
      roas: 5.5,
      breakEven: 2,
      verdict: "above",
    })
  })

  it("is below when ads bring in less than that, and not when they match it exactly", () => {
    expect(checkRoas({ spend: 10_000, sales: 19_999, clicks: 100 }, product).verdict).toBe("below")
    expect(checkRoas({ spend: 10_000, sales: 20_000, clicks: 100 }, product).verdict).toBe("above")
  })

  it("does not judge a campaign on fewer than 100 clicks", () => {
    expect(checkRoas({ spend: 10_000, sales: 0, clicks: 99 }, product)).toEqual({ roas: 0, breakEven: 2, verdict: "too_few_clicks" })
  })

  it("has no ROAS without spend", () => {
    expect(checkRoas({ spend: 0, sales: 5_000, clicks: 0 }, product)).toEqual({ roas: null, breakEven: 2, verdict: null })
  })

  it("has no break-even without sales, a single product or a complete product cost", () => {
    const ads = { spend: 10_000, sales: 50_000, clicks: 500 }
    const unknown = { roas: 5, breakEven: null, verdict: null }
    expect(checkRoas(ads, null)).toEqual(unknown)
    expect(checkRoas(ads, { ...product, sales: 0, fees: 0, cost: 0 })).toEqual(unknown)
    expect(checkRoas(ads, { ...product, costComplete: false })).toEqual(unknown)
  })

  it("is always below for a product that loses money before ads", () => {
    const losing = { ...product, cost: 80_000 }
    expect(checkRoas({ spend: 10_000, sales: 900_000, clicks: 500 }, losing)).toEqual({
      roas: 90,
      breakEven: null,
      verdict: "loses_before_ads",
    })
  })
})
