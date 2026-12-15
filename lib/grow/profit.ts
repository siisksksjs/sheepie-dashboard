import { calculateSalesOrder, type SalesPackSize } from "@/supabase/functions/_shared/sales-metrics"
import { PRODUCT_ROWS, rowForSku, rowLabel, type ProductRowKey } from "./products"

export type ProfitOrder = {
  channelFees: number | null
  externalStatus: string | null
  source: string
  lines: { sku: string; quantity: number; packSize: string | null; sellingPrice: number; unitCost: number | null }[]
}

export type ProfitRow = {
  key: ProductRowKey | "unassigned"
  label: string
  units: number
  sales: number
  fees: number
  cost: number
  ads: number
  /** After Shopee fees, product cost and ads. Before packaging, salaries and rent. */
  profit: number
  /** Ads as a share of sales; null without sales. */
  adShare: number | null
  costComplete: boolean
}

export type ProfitReport = {
  rows: ProfitRow[]
  total: ProfitRow
  /** Shopee's fees can still change for orders it has not completed. */
  estimate: boolean
  adsMissingDays: number
}

type Sums = Pick<ProfitRow, "units" | "sales" | "fees" | "cost" | "ads" | "costComplete">

/** A smaller gap between Shopee's shop total and its campaigns is rounding. */
const ROUNDING_LIMIT = 1_000

const empty = (): Sums => ({ units: 0, sales: 0, fees: 0, cost: 0, ads: 0, costComplete: true })

function toRow(key: ProfitRow["key"], label: string, sums: Sums): ProfitRow {
  const [sales, fees, cost, ads] = [sums.sales, sums.fees, sums.cost, sums.ads].map(Math.round)
  return {
    key,
    label,
    units: sums.units,
    sales,
    fees,
    cost,
    ads,
    profit: Math.round(sums.sales - sums.fees - sums.cost - sums.ads),
    adShare: sales > 0 ? ads / sales : null,
    costComplete: sums.costComplete,
  }
}

export function buildProfit(input: {
  orders: ProfitOrder[]
  bundleSkus: ReadonlySet<string>
  listingRow: ReadonlyMap<number, ProductRowKey | null>
  campaignItems: ReadonlyMap<number, number[]>
  campaignDays: { campaignId: number; spend: number }[]
  shopAdTotal: number
  shopAdDayCount: number
  periodDays: number
}): ProfitReport {
  const sums = new Map<ProfitRow["key"], Sums>()
  const sumsFor = (key: ProfitRow["key"]) => {
    const existing = sums.get(key) ?? empty()
    sums.set(key, existing)
    return existing
  }

  for (const order of input.orders) {
    const metrics = calculateSalesOrder({
      channelFees: order.channelFees,
      lines: order.lines.map((line, index) => ({
        key: String(index),
        quantity: line.quantity,
        packSize: line.packSize as SalesPackSize | null,
        sellingPrice: line.sellingPrice,
        unitCost: line.unitCost,
      })),
    })
    metrics.lines.forEach((line, index) => {
      const row = sumsFor(rowForSku(order.lines[index].sku, input.bundleSkus))
      row.units += line.units
      row.sales += line.gmv
      row.fees += line.channelFees
      row.cost += line.cogs
      row.costComplete &&= line.hasCompleteCostData
    })
  }

  let campaignTotal = 0
  for (const { campaignId, spend } of input.campaignDays) {
    const rows = new Set((input.campaignItems.get(campaignId) ?? []).map((item) => input.listingRow.get(item) ?? null))
    const only = rows.size === 1 ? [...rows][0] : null
    sumsFor(only ?? "unassigned").ads += spend
    campaignTotal += spend
  }
  // Spend in Shopee's shop total that it lists under no product campaign.
  const missing = input.shopAdTotal - campaignTotal
  if (missing >= ROUNDING_LIMIT) sumsFor("unassigned").ads += missing

  const order: ProfitRow["key"][] = [...PRODUCT_ROWS.map((row) => row.key), "unassigned"]
  const total = empty()
  const rows: ProfitRow[] = []
  for (const key of order) {
    const row = sums.get(key)
    if (!row || (row.sales === 0 && row.ads === 0 && row.units === 0)) continue
    rows.push(toRow(key, key === "unassigned" ? "Unassigned ads" : rowLabel(key), row))
    total.units += row.units
    total.sales += row.sales
    total.fees += row.fees
    total.cost += row.cost
    total.ads += row.ads
    total.costComplete &&= row.costComplete
  }

  return {
    rows,
    // There is no "total" product, so the key is never used for lookups.
    total: toRow("other", "Total", total),
    estimate: input.orders.some((o) => o.source === "shopee_api" && o.externalStatus !== "COMPLETED"),
    adsMissingDays: Math.max(0, input.periodDays - input.shopAdDayCount),
  }
}
