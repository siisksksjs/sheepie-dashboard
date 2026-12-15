import { addDays } from "./dates"
import type { GrowEvent } from "./events"

const HORIZON_DAYS = 365
const LATE_ARRIVAL_DAYS = 7
/** Adding up daily averages leaves tiny remainders; this much stock is none. */
const NO_STOCK = 1e-6

export type Incoming = { quantity: number; expected: string; late: boolean }
export type ForecastInput = {
  today: string
  stock: number
  avgDaily: number
  incoming: Incoming[]
  leadDays: number
  slowestLeadDays: number
  bufferDays: number
  events: GrowEvent[]
  upliftPercent: number
}
export type Forecast = {
  /** Null when stock lasts over a year or nothing sells. */
  firstRunOut: string | null
  /** Days from the first run-out to the next shipment. */
  gapDays: number
  /** When stock ends with nothing more on the way. */
  finalRunOut: string | null
  orderBy: string | null
  worstOrderBy: string | null
  overdue: boolean
}

const daysApart = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

export function forecastStock(input: ForecastInput): Forecast {
  const { today, avgDaily, incoming, leadDays, slowestLeadDays, bufferDays, events, upliftPercent } = input
  let firstRunOut: string | null = null
  let gapDays = 0
  let finalRunOut: string | null = null

  const waiting = [...incoming].sort((a, b) => a.expected.localeCompare(b.expected))
  let stock = input.stock
  for (let day = 0; avgDaily > 0 && day <= HORIZON_DAYS && !finalRunOut; day += 1) {
    const date = addDays(today, day)
    // Today's sales are already in the stock count.
    if (day > 0) {
      while (waiting.length > 0 && waiting[0].expected <= date) stock += waiting.shift()?.quantity ?? 0
      const isEvent = events.some((event) => event.start <= date && date <= event.end)
      stock -= avgDaily * (isEvent ? 1 + upliftPercent / 100 : 1)
    }
    if (stock > NO_STOCK) continue
    stock = 0
    if (!firstRunOut) {
      firstRunOut = date
      gapDays = waiting.length > 0 ? daysApart(date, waiting[0].expected) : 0
    }
    if (waiting.length === 0) finalRunOut = date
  }

  const orderBy = finalRunOut && addDays(finalRunOut, -leadDays - bufferDays)
  return {
    firstRunOut,
    gapDays,
    finalRunOut,
    orderBy,
    worstOrderBy: finalRunOut && addDays(finalRunOut, -slowestLeadDays - bufferDays),
    overdue: orderBy !== null && orderBy <= today,
  }
}

/** A shipment past its expected date is assumed to be a week away. */
export function expectedArrival(orderDate: string, leadDays: number, today: string): { expected: string; late: boolean } {
  const expected = addDays(orderDate, leadDays)
  return expected < today ? { expected: addDays(today, LATE_ARRIVAL_DAYS), late: true } : { expected, late: false }
}
