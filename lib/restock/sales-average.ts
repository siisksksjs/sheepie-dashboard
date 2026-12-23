/** How fast a product sells while it has stock. Pure. */
import { calculateInStockDays } from "./in-stock-days"

/** The first day of the dashboard's usual sales average. */
export const SALES_AVERAGE_START_DAY = "2026-06-01"

/** Units per day in stock between two days, both included, and how many days that was. */
export function salesPerInStockDay({ unitsSold, ...window }: { unitsSold: number } & Parameters<typeof calculateInStockDays>[0]) {
  const inStockDays = calculateInStockDays(window)
  return { inStockDays, daily: unitsSold / Math.max(1, inStockDays) }
}
