import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { DayItems, SalesCalendar } from "@/components/reports/sales-calendar"
import { bestDay, cellRupiah, metricText, monthCells, shortMetric, type CalendarDay } from "./calendar"

const day = (orders: number, units: number, gmv: number, revenue: number): CalendarDay => ({
  orders, units, gmv, revenue, items: [{ sku: "Lumi-001", name: "Eye mask - Blue", quantity: units, gmv, revenue }],
})
const days = { "2026-12-11": day(21, 36, 9_940_000, 8_753_000), "2026-12-12": day(57, 82, 19_788_000, 16_980_000) }

describe("monthCells", () => {
  it("starts on the right weekday and has every day", () => {
    const cells = monthCells(2026, 12) // 1 December 2026 is a Tuesday
    expect(cells.slice(0, 3)).toEqual([null, null, { date: "2026-12-01", day: 1 }])
    expect(cells.at(-1)).toEqual({ date: "2026-12-31", day: 31 })
    expect(monthCells(2028, 2).filter(Boolean)).toHaveLength(29)
  })
})

describe("calendar numbers", () => {
  it("are short enough for a phone", () => {
    expect(shortMetric("units", 82)).toBe("82")
    expect(shortMetric("gmv", 19_788_000)).toBe("19,8jt")
    expect(shortMetric("revenue", 119_788_000)).toBe("120jt")
    expect(shortMetric("gmv", 633_500)).toBe("634rb")
    expect(cellRupiah(633_500)).toBe("Rp 634 rb")
    expect(cellRupiah(16_980_000)).toBe("Rp 17 jt")
    expect(cellRupiah(0)).toBe("Rp 0")
  })

  it("name the best day", () => {
    expect(metricText("units", bestDay(days, "units"))).toBe("82 units")
    expect(metricText("gmv", bestDay(days, "gmv"))).toMatch(/19\.788\.000/)
    expect(bestDay({}, "gmv")).toBe(0)
  })
})

describe("SalesCalendar", () => {
  const html = renderToStaticMarkup(
    createElement(SalesCalendar, { year: 2026, month: 12, days, metric: "gmv", max: bestDay(days, "gmv"), onSelect: () => {} })
  )

  it("shows the chosen number in a narrow space and everything in a wide one", () => {
    expect(html).toContain("@container")
    expect(html).toMatch(/@3xl:hidden[^>]*>19,8jt</)
    expect(html).toContain("57 orders")
  })

  it("keeps days without orders quiet but readable for screen readers", () => {
    expect(html).not.toContain(">0 orders")
    expect(html).toContain("Open details for 2026-12-25: 0 orders")
  })
})

it("lists what sold on a day", () => {
  const html = renderToStaticMarkup(createElement(DayItems, { day: days["2026-12-12"] }))
  expect(html).toContain("Eye mask - Blue")
  expect(html).toContain("82 units")
  expect(renderToStaticMarkup(createElement(DayItems, { day: undefined }))).toContain("Nothing sold on this day.")
})
