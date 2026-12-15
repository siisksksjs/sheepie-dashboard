import { describe, expect, it } from "vitest"

import { addDays, daysInclusive, jakartaDate, jakartaHour, mondayOf, resolvePeriod } from "./dates"

describe("Jakarta dates", () => {
  it("rolls over at 17:00 UTC", () => {
    expect(jakartaDate(new Date("2026-12-14T16:59:00Z"))).toBe("2026-12-14")
    expect(jakartaDate(new Date("2026-12-14T17:30:00Z"))).toBe("2026-12-15")
    expect(jakartaHour(new Date("2026-12-14T17:30:00Z"))).toBe(0)
    expect(jakartaHour(new Date("2026-12-15T10:59:00Z"))).toBe(17)
  })

  it("adds and counts days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28")
    expect(daysInclusive("2026-11-17", "2026-12-14")).toBe(28)
  })
})

describe("mondayOf", () => {
  it("finds the Monday of a date's week", () => {
    expect(["2026-12-14", "2026-12-20", "2027-01-01"].map(mondayOf)).toEqual(["2026-12-14", "2026-12-14", "2026-12-28"])
  })
})

describe("resolvePeriod", () => {
  const range = (key: string | undefined, today: string) => {
    const { start, end } = resolvePeriod(key, today)
    return [start, end]
  }

  it("ends yesterday, because today is still running", () => {
    expect(range("7d", "2026-12-15")).toEqual(["2026-12-08", "2026-12-14"])
    expect(range("28d", "2026-12-15")).toEqual(["2026-11-17", "2026-12-14"])
    expect(range("month", "2026-12-15")).toEqual(["2026-12-01", "2026-12-14"])
  })

  it("shows today alone on the first of the month", () => {
    expect(range("month", "2027-01-01")).toEqual(["2027-01-01", "2027-01-01"])
  })

  it("covers the whole previous month, across a new year", () => {
    expect(range("last_month", "2027-01-05")).toEqual(["2026-12-01", "2026-12-31"])
  })

  it("falls back to 28 days for an unknown period", () => {
    expect(resolvePeriod("nonsense", "2026-12-15").key).toBe("28d")
    expect(resolvePeriod(undefined, "2026-12-15").key).toBe("28d")
  })
})
