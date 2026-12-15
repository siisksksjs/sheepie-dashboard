import { addDays } from "./dates"

const BASELINE_DAYS = 28
const MIN_BASELINE_DAYS = 14

export type GrowEvent = { name: string; start: string; end: string; kind: "double_date" | "payday" | "other" }
export type DayTotals = { date: string; sales: number; orders: number; ads: number; profit: number }
type Totals = Omit<DayTotals, "date">
export type Recap = {
  event: GrowEvent
  inProgress: boolean
  /** Event days that are over, and how many of those have data. The totals cover only the latter. */
  finishedDays: number
  countedDays: number
  actual: Totals
  /** What the same number of ordinary days would bring; null without enough history. */
  normal: Totals | null
  baselineDays: number
}

const FIELDS = ["sales", "orders", "ads", "profit"] as const

function sum(days: DayTotals[]): Totals {
  const totals = { sales: 0, orders: 0, ads: 0, profit: 0 }
  for (const day of days) for (const field of FIELDS) totals[field] += day[field]
  return totals
}

/** An event's finished days against the latest ordinary days before it. Null until a day is finished. */
export function buildRecap(
  event: GrowEvent,
  events: GrowEvent[],
  days: ReadonlyMap<string, DayTotals>,
  today: string
): Recap | null {
  const eventDays: DayTotals[] = []
  let finishedDays = 0
  for (let date = event.start; date <= event.end && date < today; date = addDays(date, 1)) {
    finishedDays += 1
    const day = days.get(date)
    if (day) eventDays.push(day)
  }
  if (eventDays.length === 0) return null

  const sales = events.filter((other) => other.kind !== "other")
  const baseline = [...days.values()]
    .filter((day) => day.date < event.start && !sales.some((sale) => day.date >= sale.start && day.date <= sale.end))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, BASELINE_DAYS)

  let normal: Totals | null = null
  if (baseline.length >= MIN_BASELINE_DAYS) {
    normal = sum(baseline)
    for (const field of FIELDS) normal[field] = Math.round((normal[field] / baseline.length) * eventDays.length)
  }
  return {
    event,
    inProgress: event.end >= today,
    finishedDays,
    countedDays: eventDays.length,
    actual: sum(eventDays),
    normal,
    baselineDays: baseline.length,
  }
}
