import { describe, expect, it } from "vitest"

import { adDaysByListing, checkAdConversion, viewConversion } from "./conversion"
import { addDays } from "./dates"

const LAST = "2026-12-14"

/** 28 earlier days, then the 7 days ending on LAST. */
function days(before: [clicks: number, orders: number], recent: [clicks: number, orders: number][]) {
  return [
    ...Array.from({ length: 28 }, (_, i) => ({ date: addDays(LAST, -34 + i), clicks: before[0], directOrders: before[1] })),
    ...recent.map(([clicks, directOrders], i) => ({ date: addDays(LAST, -6 + i), clicks, directOrders })),
  ]
}
const threeOrders = (clicks: number): [number, number][] =>
  Array.from({ length: 7 }, (_, i) => [clicks, i < 3 ? 1 : 0])

describe("checkAdConversion", () => {
  it("flags a drop of 30% or more", () => {
    const check = checkAdConversion(days([50, 2], threeOrders(20)), LAST)
    expect(check.before).toBeCloseTo(0.04)
    expect(check.recent).toBeCloseTo(3 / 140)
    expect(check).toMatchObject({ recentClicks: 140, dropped: true })
  })

  it("does not flag a small change", () => {
    expect(checkAdConversion(days([50, 2], Array(7).fill([50, 2])), LAST).dropped).toBe(false)
  })

  it("needs 100 recent clicks before it judges", () => {
    const recent = threeOrders(13)
    recent[0][0] = 12
    expect(checkAdConversion(days([50, 2], recent), LAST)).toMatchObject({ recentClicks: 90, dropped: false })
  })

  it("has nothing to compare with when there were no earlier clicks", () => {
    expect(checkAdConversion(days([0, 0], threeOrders(20)), LAST)).toMatchObject({ before: null, dropped: false })
  })

  it("ignores days after the last complete day", () => {
    const data = [...days([50, 2], threeOrders(20)), { date: addDays(LAST, 1), clicks: 9_999, directOrders: 0 }]
    expect(checkAdConversion(data, LAST).recentClicks).toBe(140)
  })
})

describe("viewConversion", () => {
  it("keeps collecting until there are 30 readings", () => {
    expect(viewConversion(7_000, 100, 29)).toEqual({ status: "collecting", readings: 29 })
    expect(viewConversion(5_000, 100, 30)).toEqual({ status: "ready", rate: 0.02 })
  })

  it("has no rate without views", () => {
    expect(viewConversion(0, 0, 30)).toEqual({ status: "ready", rate: null })
  })
})

describe("adDaysByListing", () => {
  const day = (campaignId: number, date: string, clicks: number) => ({ campaignId, date, clicks, directOrders: 1 })

  it("adds up a listing's campaigns and leaves out campaigns for several listings", () => {
    const campaigns = [
      { campaignId: 1, itemIds: [10] },
      { campaignId: 2, itemIds: [10] },
      { campaignId: 3, itemIds: [10, 20] },
    ]
    const result = adDaysByListing(campaigns, [day(1, LAST, 5), day(2, LAST, 7), day(3, LAST, 100), day(9, LAST, 100)])
    expect([...result]).toEqual([
      [10, [{ date: LAST, clicks: 5, directOrders: 1 }, { date: LAST, clicks: 7, directOrders: 1 }]],
    ])
  })
})
