import { getJakartaToday } from "@/lib/utils"

const DAY_MS = 86_400_000

export type Period = { key: "7d" | "28d" | "month" | "last_month"; start: string; end: string; label: string }

export function jakartaDate(now: Date): string {
  return getJakartaToday(now)
}

export function jakartaHour(now: Date): number {
  // Jakarta is UTC+7 all year.
  return (now.getUTCHours() + 7) % 24
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export function daysInclusive(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1
}

/** The Monday of the date's week. */
export function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((weekday + 6) % 7))
}

/** Periods end yesterday: today's sales and ads are still coming in. */
export function resolvePeriod(key: string | undefined, today: string): Period {
  const yesterday = addDays(today, -1)
  const monthStart = `${today.slice(0, 7)}-01`
  switch (key) {
    case "7d":
      return { key, start: addDays(today, -7), end: yesterday, label: "Last 7 days" }
    case "month":
      return { key, start: monthStart, end: yesterday < monthStart ? monthStart : yesterday, label: "This month" }
    case "last_month": {
      const end = addDays(monthStart, -1)
      return { key, start: `${end.slice(0, 7)}-01`, end, label: "Last month" }
    }
    default:
      return { key: "28d", start: addDays(today, -28), end: yesterday, label: "Last 28 days" }
  }
}
