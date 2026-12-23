/** What sales bring in: per day for the budget, per unit for the planner. Pure. */
import { daysInclusive } from "@/lib/grow/dates"
import { calculateSalesOrder, type SalesPackSize } from "@/supabase/functions/_shared/sales-metrics"

export type PaidOrder = {
  date: string
  channelFees: number | null
  lines: { sku: string; quantity: number; packSize: string | null; sellingPrice: number }[]
}

/** Each line with its units and what it paid out after the channel's fees. */
function payout(order: PaidOrder) {
  return calculateSalesOrder({
    channelFees: order.channelFees,
    lines: order.lines.map((line) => ({ ...line, key: line.sku, packSize: line.packSize as SalesPackSize | null })),
  }).lines
}

/** Net payout per day from `from` to `to`, both included, before the stock budget's share. */
export function dailyIncome(orders: PaidOrder[], from: string, to: string): number {
  const net = orders
    .filter((order) => order.date >= from && order.date <= to)
    .flatMap(payout)
    .reduce((sum, line) => sum + line.revenue, 0)
  return net / daysInclusive(from, to)
}

/** Net payout per unit of each SKU. A kit's money is split over its parts by product cost. */
export function netPricePerUnit(
  orders: PaidOrder[],
  kits: { bundle: string; sku: string; quantity: number }[],
  costs: Map<string, number>,
): Map<string, number> {
  const sold = new Map<string, { net: number; units: number }>()
  const add = (sku: string, net: number, units: number) => {
    const sum = sold.get(sku) ?? { net: 0, units: 0 }
    sold.set(sku, { net: sum.net + net, units: sum.units + units })
  }

  for (const line of orders.flatMap(payout)) {
    const parts = kits.filter((kit) => kit.bundle === line.key)
    if (parts.length === 0) {
      add(line.key, line.revenue, line.units)
      continue
    }
    // Without every part's cost the split would hand one part another's money.
    if (!parts.every((part) => costs.has(part.sku))) continue
    const weight = (part: (typeof parts)[number]) => (costs.get(part.sku) ?? 0) * part.quantity
    const total = parts.reduce((sum, part) => sum + weight(part), 0)
    for (const part of parts) add(part.sku, (line.revenue * weight(part)) / total, line.units * part.quantity)
  }

  return new Map([...sold].map(([sku, { net, units }]) => [sku, net / units]))
}
