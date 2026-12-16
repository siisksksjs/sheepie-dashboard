import { formatCompactRupiahAxis } from "@/lib/reports/presentation"

const moment = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
})
const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })
const roas = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 })

/** "15 Dec, 05:31" in Jakarta time. */
export function formatMoment(iso: string): string {
  return moment.format(new Date(iso))
}

/** "15 Dec" for a YYYY-MM-DD date. */
export function formatDay(date: string): string {
  return day.format(new Date(`${date}T00:00:00Z`))
}

export function formatPercent(share: number | null): string {
  return share === null ? "–" : percent.format(share)
}

/** "5.5": sales for each rupiah of ads. */
export function formatRoas(value: number | null): string {
  return value === null ? "–" : roas.format(value)
}

/** "Rp 26,1 jt", for places where the full amount does not fit. */
export function formatShortRupiah(amount: number): string {
  const short = formatCompactRupiahAxis(Math.abs(amount))
  return amount < 0 ? `-${short}` : short
}
