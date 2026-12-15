import { describe, expect, it } from "vitest"

import { addDays } from "./dates"
import { buildRecap, type DayTotals, type GrowEvent } from "./events"

const twelve: GrowEvent = { name: "12.12", start: "2026-12-12", end: "2026-12-12", kind: "double_date" }
const payday: GrowEvent = { name: "Payday Nov 2026", start: "2026-11-25", end: "2026-11-30", kind: "payday" }
const events = [twelve, payday]
const TODAY = "2026-12-15"

/** `count` days ending on `end`, each with the same totals. */
function flat(end: string, count: number, orders: number): Map<string, DayTotals> {
  return new Map(
    Array.from({ length: count }, (_, i) => {
      const date = addDays(end, -i)
      return [date, { date, orders, sales: orders * 100, ads: 10, profit: orders * 10 }] as const
    })
  )
}

describe("buildRecap", () => {
  it("compares the day with a normal day", () => {
    const days = flat("2026-12-14", 60, 8)
    days.set("2026-12-12", { date: "2026-12-12", orders: 29, sales: 2_900, ads: 50, profit: 290 })
    expect(buildRecap(twelve, events, days, TODAY)).toMatchObject({
      inProgress: false,
      baselineDays: 28,
      actual: { orders: 29, sales: 2_900, ads: 50, profit: 290 },
      normal: { orders: 8, sales: 800, ads: 10, profit: 80 },
    })
  })

  it("leaves other sale days out of normal and reaches further back instead", () => {
    const days = flat("2026-12-14", 60, 8)
    for (let i = 0; i < 6; i++) {
      const date = addDays(payday.start, i)
      days.set(date, { date, orders: 500, sales: 0, ads: 0, profit: 0 })
    }
    expect(buildRecap(twelve, events, days, TODAY)).toMatchObject({ baselineDays: 28, normal: { orders: 8 } })
  })

  it("scales normal to the length of the event", () => {
    expect(buildRecap(payday, events, flat("2026-12-14", 60, 8), TODAY)?.normal?.orders).toBe(48)
  })

  it("counts finished days only while an event is running", () => {
    const recap = buildRecap(payday, events, flat("2026-11-26", 60, 8), "2026-11-27")
    expect(recap).toMatchObject({ inProgress: true, actual: { orders: 16 }, normal: { orders: 16 } })
  })

  it("says how many finished days have no data", () => {
    const days = flat("2026-12-14", 60, 8)
    for (const date of ["2026-11-26", "2026-11-28"]) days.delete(date)
    expect(buildRecap(payday, events, days, TODAY)).toMatchObject({ finishedDays: 6, countedDays: 4, actual: { orders: 32 }, normal: { orders: 32 } })
  })

  it("is empty until the first event day is over", () => {
    const days = flat("2026-12-11", 60, 8)
    expect(buildRecap(twelve, events, days, "2026-12-11")).toBeNull()
    expect(buildRecap(twelve, events, days, "2026-12-12")).toBeNull()
  })

  it("has no normal with fewer than 14 earlier days", () => {
    expect(buildRecap(twelve, [twelve], flat("2026-12-14", 13, 8), TODAY)).toMatchObject({ normal: null, baselineDays: 10 })
  })

  it("does not treat a whole Ramadan as a sale period", () => {
    const ramadan: GrowEvent = { name: "Ramadan", start: "2026-11-01", end: "2026-12-11", kind: "other" }
    expect(buildRecap(twelve, [twelve, ramadan], flat("2026-12-14", 60, 8), TODAY)?.baselineDays).toBe(28)
  })
})
