import { expect, it } from "vitest"

import { parseSettings } from "./settings"

it("accepts a fee and a packaging cost that can be right", () => {
  expect(parseSettings({ feePercent: 24.5, packagingCost: 3_500 })).toEqual({ feeRate: 0.245, packagingCost: 3_500 })
})

it.each([null, {}, { feePercent: 0.28, packagingCost: 0 }, { feePercent: 51, packagingCost: 0 }, { feePercent: NaN, packagingCost: 0 },
  { feePercent: 28, packagingCost: -1 }, { feePercent: 28, packagingCost: 1.5 }, { feePercent: 28, packagingCost: 100_001 }, { feePercent: "28", packagingCost: 0 }])(
  "refuses %j", (input) => expect(parseSettings(input)).toBeNull()
)
