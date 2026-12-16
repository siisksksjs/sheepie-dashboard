import { describe, expect, it } from "vitest"

import { formatDay, formatMoment, formatPercent, formatRoas, formatShortRupiah } from "./format"

describe("Grow formats", () => {
  it("shows moments in Jakarta time", () => {
    expect(formatMoment("2026-12-14T22:31:00Z")).toBe("15 Dec, 05:31")
  })

  it("shows days and ranges of days", () => {
    expect(formatDay("2026-12-12")).toBe("12 Dec")
  })

  it("keeps one decimal only when it says something", () => {
    expect(formatPercent(0.1385)).toBe("13.9%")
    expect(formatPercent(0.2)).toBe("20%")
    expect(formatPercent(null)).toBe("–")
  })

  it("shows ROAS with one decimal", () => {
    expect(formatRoas(5.5003)).toBe("5.5")
    expect(formatRoas(9)).toBe("9.0")
    expect(formatRoas(null)).toBe("–")
  })

  it("shortens rupiah and keeps the minus sign", () => {
    expect(formatShortRupiah(26_099_502)).toBe("Rp 26,1 jt")
    expect(formatShortRupiah(-1_500_000)).toBe("-Rp 1,5 jt")
  })
})
