import { getReorderRecommendations } from "@/lib/actions/orders"
import { DEFAULT_ROUTE_SETTINGS } from "@/lib/restock/guidance"
import { buildLedgerSalesUnitsBySku } from "@/lib/restock/ledger-sales-units"
import { salesPerInStockDay } from "@/lib/restock/sales-average"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { createClient } from "@/lib/supabase/server"
import type { GrowEventRow } from "@/lib/types/database.types"
import { addDays, jakartaDate } from "./dates"
import { expectedArrival, forecastStock, type ForecastInput, type Incoming } from "./forecast"
import { must } from "./load"

const RECENT_DAYS = 28

export type ForecastItem = {
  sku: string
  name: string
  stock: number
  /** The dashboard's usual speed, as on Today and Products. */
  avgDaily: number
  recentDaily: number
  routes: (Omit<ForecastInput, "today" | "stock" | "avgDaily" | "upliftPercent"> & {
    mode: "Air" | "Sea"
    isFallback: boolean
  })[]
}

const recentStart = (today: string) => addDays(today, 1 - RECENT_DAYS)

type LedgerRow = { entry_date: string; sku: string; movement_type: string; quantity: number }

/** Units sold per day in stock over the last weeks, and how many days that was. */
export function recentSales(ledgerRows: LedgerRow[], sku: string, stock: number, today: string) {
  const start = recentStart(today)
  const deltas = ledgerRows.filter((row) => row.sku === sku && row.entry_date >= start)
  return salesPerInStockDay({
    unitsSold: buildLedgerSalesUnitsBySku([sku], deltas).get(sku) ?? 0,
    currentStock: stock,
    startDate: start,
    endDate: today,
    deltas,
  })
}

/** Stock, speed and shipments per product and colour, the soonest to run out first. */
export async function getRestockForecast(now: Date): Promise<ForecastItem[]> {
  const supabase = await createClient()
  const today = jakartaDate(now)
  const { recommendations } = await getReorderRecommendations()
  const skus = [...new Set(recommendations.map((row) => row.sku))]

  const [stockRows, ledger, batches, eventRows] = await Promise.all([
    supabase.from("stock_on_hand").select("sku, current_stock").in("sku", skus),
    fetchAllRows<LedgerRow>(() =>
      supabase
        .from("inventory_ledger")
        .select("id, entry_date, sku, movement_type, quantity")
        .in("sku", skus)
        .gte("entry_date", recentStart(today))
        // Entries carry a time, so "up to today" would leave out most of today.
        .lt("entry_date", addDays(today, 1))
        .order("id")
    ),
    supabase.from("inventory_purchase_batches").select("id, order_date, shipping_mode").eq("restock_status", "in_transit"),
    supabase.from("grow_events").select("*").gte("end_date", today).order("start_date"),
  ])
  const stockBySku = new Map(
    (must(stockRows) as { sku: string; current_stock: number }[]).map((row) => [row.sku, Number(row.current_stock)])
  )
  const ledgerRows = must(ledger)
  const shipments = must(batches) as { id: string; order_date: string; shipping_mode: "air" | "sea" | null }[]
  const shipmentItems = must(
    await supabase
      .from("inventory_purchase_batch_items")
      .select("batch_id, sku, quantity")
      .in("batch_id", shipments.map((shipment) => shipment.id))
  ) as { batch_id: string; sku: string; quantity: number }[]
  const events = (must(eventRows) as GrowEventRow[]).map((row) => ({
    name: row.name,
    start: row.start_date,
    end: row.end_date,
    kind: row.kind,
  }))

  const items = skus.map((sku): ForecastItem => {
    const rows = recommendations.filter((row) => row.sku === sku)
    const stock = stockBySku.get(sku) ?? 0
    const leadDays = (row: (typeof rows)[number]) => row.learnedLeadDays ?? row.leadMax
    /** A shipment without a recorded mode is taken to be on the slower route. */
    const shipmentLead = (mode: "air" | "sea" | null) => {
      if (mode === null) return Math.max(...rows.map(leadDays))
      const route = rows.find((row) => row.mode.toLowerCase() === mode)
      return route ? leadDays(route) : DEFAULT_ROUTE_SETTINGS[mode].fallbackLeadMax
    }
    const incoming = shipments
      .flatMap(({ id, order_date, shipping_mode }) =>
        shipmentItems
          .filter((item) => item.batch_id === id && item.sku === sku)
          .map((item): Incoming => ({
            quantity: Number(item.quantity),
            ...expectedArrival(order_date, shipmentLead(shipping_mode), today),
          }))
      )
      .sort((a, b) => a.expected.localeCompare(b.expected))
    return {
      sku,
      name: rows[0].name,
      stock,
      avgDaily: rows[0].avgDaily,
      recentDaily: recentSales(ledgerRows, sku, stock, today).daily,
      routes: rows.map((row) => ({
        mode: row.mode === "Air" ? "Air" : "Sea",
        isFallback: row.isFallback,
        leadDays: leadDays(row),
        slowestLeadDays: row.slowestLeadDays ?? row.leadMax,
        bufferDays: row.buffer,
        incoming,
        events,
      })),
    }
  })

  const runOut = (item: ForecastItem) =>
    forecastStock({ ...item, ...item.routes[0], today, upliftPercent: 0 }).firstRunOut ?? "9999"
  return items.sort((a, b) => runOut(a).localeCompare(runOut(b)) || a.sku.localeCompare(b.sku))
}
