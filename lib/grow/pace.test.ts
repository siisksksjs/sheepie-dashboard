import { describe, expect, it } from "vitest"

import { balanceIsLow, balanceRunway, budgetUsedEarly } from "./pace"

describe("ad balance", () => {
  it("says how many days the balance lasts at last week's pace", () => {
    const runway = balanceRunway(6_213_348, Array(7).fill(370_000))
    expect(runway.averagePerDay).toBe(370_000)
    expect(runway.daysLeft).toBeCloseTo(16.8, 1)
  })

  it("has no answer without recent spend", () => {
    expect(balanceRunway(1_000_000, Array(7).fill(0)).daysLeft).toBeNull()
    expect(balanceRunway(1_000_000, [])).toEqual({ averagePerDay: null, daysLeft: null })
  })

  it("is low under 5 days", () => {
    expect(balanceIsLow(4.9)).toBe(true)
    expect(balanceIsLow(5)).toBe(false)
    expect(balanceIsLow(null)).toBe(false)
  })
})

describe("budgetUsedEarly", () => {
  const campaign = { status: "ongoing", dailyBudget: 150_000, spendToday: 142_500 }

  it("fires at 95% of the budget before 18:00", () => {
    expect(budgetUsedEarly(campaign, 17)).toBe(true)
    expect(budgetUsedEarly({ ...campaign, spendToday: 142_499 }, 17)).toBe(false)
    expect(budgetUsedEarly({ ...campaign, spendToday: 150_000 }, 18)).toBe(false)
  })

  it("ignores unlimited budgets and campaigns that are not running", () => {
    expect(budgetUsedEarly({ status: "ongoing", dailyBudget: 0, spendToday: 90_000 }, 9)).toBe(false)
    expect(budgetUsedEarly({ status: "paused", dailyBudget: 150_000, spendToday: 150_000 }, 9)).toBe(false)
  })
})
