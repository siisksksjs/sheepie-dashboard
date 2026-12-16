import { formatCompactRupiahAxis } from "@/lib/reports/presentation"
import { formatCurrency } from "@/lib/utils"

export type CalendarMetric = "units" | "orders" | "gmv" | "revenue"

export type CalendarDay = {
  orders: number
  units: number
  gmv: number
  revenue: number
  items: { sku: string; name: string; quantity: number; gmv: number; revenue: number }[]
}

export const CALENDAR_METRICS: { key: CalendarMetric; label: string }[] = [
  { key: "units", label: "Units sold" },
  { key: "orders", label: "Orders" },
  { key: "gmv", label: "GMV" },
  { key: "revenue", label: "Revenue" },
]

export type CalendarCell = { date: string; day: number } | null

/** The days of a month, after one empty cell for each weekday before the 1st. Weeks start on Sunday. */
export function monthCells(year: number, month: number): CalendarCell[] {
  const blanks = new Date(year, month - 1, 1).getDay()
  const daysInMonth = new Date(year, month, 0).getDate()
  const prefix = `${year}-${String(month).padStart(2, "0")}`
  return [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => ({ date: `${prefix}-${String(i + 1).padStart(2, "0")}`, day: i + 1 })),
  ]
}

export function bestDay(days: Record<string, CalendarDay>, metric: CalendarMetric): number {
  return Object.values(days).reduce((best, day) => Math.max(best, day[metric]), 0)
}

/** A shortened amount for a calendar cell. Only amounts from 1 to 100 million keep a decimal. */
export function cellRupiah(value: number): string {
  const step = value >= 100_000_000 && value < 1_000_000_000 ? 1_000_000 : value >= 1_000 && value < 1_000_000 ? 1_000 : 1
  return formatCompactRupiahAxis(Math.round(value / step) * step)
}

/** The number on its own, short enough for a phone's calendar cell: 82, 19,8jt. */
export function shortMetric(metric: CalendarMetric, value: number): string {
  if (metric === "units" || metric === "orders") return value.toLocaleString("id-ID")
  return cellRupiah(value).replace(/^Rp\s|\s(?=\D+$)/g, "")
}

export function metricText(metric: CalendarMetric, value: number): string {
  return metric === "units" || metric === "orders" ? `${value.toLocaleString("id-ID")} ${metric}` : formatCurrency(value)
}

/** Green that gets stronger towards the highest value. */
export function heatColor(value: number, max: number): string | undefined {
  return value > 0 && max > 0 ? `rgba(16,185,129,${(0.12 + (value / max) * 0.42).toFixed(3)})` : undefined
}
