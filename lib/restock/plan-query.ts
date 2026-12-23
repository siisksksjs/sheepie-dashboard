/** Reads the shop's data for the restock plan. A missing number must be loud, never a silent zero. */
import { addDays, jakartaDate } from "@/lib/grow/dates"
import { expectedArrival } from "@/lib/grow/forecast"
import { recentSales } from "@/lib/grow/forecast-query"
import { must } from "@/lib/grow/load"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { createClient } from "@/lib/supabase/server"
import type {
  RestockClosureRow,
  RestockFreightRateRow,
  RestockPaymentRow,
  RestockPlanProductRow,
  RestockPlanSettingsRow,
  RestockStatus,
  ShippingMode,
} from "@/lib/types/database.types"
import { QUALIFYING_SALES_STATUSES } from "@/supabase/functions/_shared/sales-metrics"

import { freightBox, freightPerUnit } from "./freight"
import { whyNoOrders, type OtherProduct } from "./other-products"
import { planRestock, type CashMove, type PlanInput, type PlanProduct, type PlanResult } from "./plan"
import {
  BILLS_KEPT_SINCE,
  notUpdated,
  toFreightProduct,
  toFreightRate,
  withoutBill,
  type Costs,
  type NotUpdated,
  type UnbilledShipment,
} from "./plan-bills"
import {
  expectedSplits,
  expensesReadSince,
  isOldReading,
  isTakenOff,
  openPayments,
  tickedByBalance,
  unpaidSince,
  upcomingTransfers,
  withoutSupplierPayment,
  type BalanceSource,
  type ChosenBalance,
  type Payment,
  type PocketReading,
} from "./plan-money"
import { dailyIncome, netPricePerUnit, type PaidOrder } from "./plan-profit"
import { productLabel } from "./plan-text"
import { toClosure } from "./plan-view"
import { buildLedgerSalesUnitsBySku } from "./ledger-sales-units"
import { SALES_AVERAGE_START_DAY, salesPerInStockDay } from "./sales-average"
import { chosenBalance, loadPocket } from "./stored-balance"

const INCOME_DAYS = 30
const PRICE_DAYS = 60
/** For a product that has not sold lately, such as one long out of stock. */
const OLD_PRICE_DAYS = 180
/** Fewer days in stock than this say too little about how fast a product sells. */
const MIN_IN_STOCK_DAYS = 14
/** How long a payment can still be found once a typed balance shows it. */
const RECENTLY_IN_BALANCE_DAYS = 30
/** A product without stock that sold this lately is still shown. */
const SOLD_LATELY_DAYS = 90
/** The first moment of that day in Jakarta. */
const BILLS_KEPT_FROM = new Date(`${BILLS_KEPT_SINCE}T00:00:00+07:00`).toISOString()
/** As far ahead as the planner checks the cash. */
const CASH_DAYS = 225

export type Shipment = { orderDate: string; items: { sku: string; quantity: number }[] }

export type RestockPlanData = {
  /** Null without a usable balance. */
  input: PlanInput | null
  /** The plan for `input` as it stands. */
  suggested: PlanResult | null
  balance: ChosenBalance
  /** Finance's Restock pocket as last read, also when it is too old for `balance`. Null before the first reading. */
  pocket: PocketReading | null
  /** `pocket` was read so long ago that a morning's reading is missing. */
  isOldReading: boolean
  /** Finance's share once it was read, else the one in Settings. */
  sharePercent: number
  monthlyBudget: number
  /** By the date and interval in Settings, which are for a typed balance only. May be today. */
  nextTransfer: CashMove | null
  /** With finance's balance: its next money after today. `counted` is finance's part of the amount, null when it is all estimated. */
  nextSplit: (CashMove & { counted: number | null }) | null
  /** With finance's balance: the day of a split that has come but is not in it, so the plan leaves it out. */
  missedSplitOn: string | null
  /** Those the balance in use does not show yet. */
  payments: Payment[]
  /** Those it shows since lately, and with finance's balance all that were set by hand, newest first. Only to look at and to undo a wrong tick: the balance already counts them. */
  recentlyInBalance: Payment[]
  /** Those that typing a balance today would tick for it, whichever balance is in use. */
  tickedByTyping: Payment[]
  settings: RestockPlanSettingsRow
  productRows: RestockPlanProductRow[]
  freightRates: RestockFreightRateRow[]
  closures: RestockClosureRow[]
  skipped: { sku: string; name: string; why: "no cost" | "no sales" | "sells below cost" }[]
  /** Every other product with stock, goods on the way or a sale lately, by SKU, switched on in Settings or not. */
  others: OtherProduct[]
  /** Shipments on the way, or received since the plan began, whose local packaging is in no payment. */
  shipmentsWithoutPackaging: UnbilledShipment[]
  /** The same for freight. */
  shipmentsWithoutFreight: UnbilledShipment[]
  /** Shipments on the way that the balance may not show, whose supplier payment is in no payment. */
  shipmentsWithoutSupplierPayment: (Shipment & { batchId: string })[]
  /** By payment id: the estimates among `payments` that may be too low, and why. */
  notUpdated: Record<string, NotUpdated>
  /** The shipments that the three lists of payments belong to, by batch id. */
  shipments: Record<string, Shipment & { shippingMode: ShippingMode | null }>
  /** Every product's name by SKU, with its colour when the name does not say it. */
  names: Record<string, string>
}

type OrderRow = {
  order_date: string
  channel_fees: number | null
  order_line_items: { sku: string; quantity: number; pack_size: string | null; selling_price: number }[] | null
}

type LedgerRow = { entry_date: string; sku: string; movement_type: string; quantity: number }

type Supabase = Awaited<ReturnType<typeof createClient>>

/** Everything that moved since the usual average began, today included. */
function loadLedger(supabase: Supabase, skus: string[], today: string) {
  return fetchAllRows<LedgerRow>(() =>
    supabase
      .from("inventory_ledger")
      .select("id, entry_date, sku, movement_type, quantity")
      .in("sku", skus)
      .gte("entry_date", SALES_AVERAGE_START_DAY)
      // Entries carry a time.
      .lt("entry_date", addDays(today, 1))
      .order("id")
  )
}

/** What the ledger ever had of products that do not sell: a new one is told apart from one that ran out long ago. */
async function loadHistories(supabase: Supabase, skus: string[]): Promise<Map<string, OtherProduct["history"]>> {
  // One row answers each question, however long the ledger is.
  const entries = (sku: string) => supabase.from("inventory_ledger").select("id").eq("sku", sku)
  return new Map(await Promise.all(skus.map(async (sku): Promise<[string, OtherProduct["history"]]> => {
    const [sales, arrivals] = await Promise.all([entries(sku).eq("movement_type", "OUT_SALE").limit(1), entries(sku).gt("quantity", 0).limit(1)])
    return [sku, (must(sales) as unknown[]).length > 0 ? "sold" : (must(arrivals) as unknown[]).length > 0 ? "stocked" : "new"]
  })))
}

/** The dashboard's usual speed, for a product too long out of stock to have a recent one. */
function usualDaily(ledgerRows: LedgerRow[], sku: string, stock: number, today: string): number {
  const deltas = ledgerRows.filter((row) => row.sku === sku)
  return salesPerInStockDay({
    unitsSold: buildLedgerSalesUnitsBySku([sku], deltas).get(sku) ?? 0,
    currentStock: stock,
    startDate: SALES_AVERAGE_START_DAY,
    endDate: today,
    deltas,
  }).daily
}

/** Paid orders of every channel, from `from` up to yesterday. */
async function loadPaidOrders(supabase: Supabase, from: string, today: string): Promise<PaidOrder[]> {
  const rows = must(
    await fetchAllRows<OrderRow>(() =>
      supabase
        .from("orders")
        .select("id, order_date, channel_fees, order_line_items(sku, quantity, pack_size, selling_price)")
        .in("status", QUALIFYING_SALES_STATUSES)
        .gte("order_date", from)
        // Order dates carry a time.
        .lt("order_date", today)
        .order("id")
    )
  )
  return rows.map((row) => ({
    date: row.order_date.slice(0, 10),
    channelFees: row.channel_fees,
    lines: (row.order_line_items ?? []).map((line) => ({
      sku: line.sku,
      quantity: line.quantity,
      packSize: line.pack_size,
      sellingPrice: Number(line.selling_price),
    })),
  }))
}

async function loadSettings(supabase: Supabase): Promise<RestockPlanSettingsRow> {
  const row = must(await supabase.from("restock_plan_settings").select("*").maybeSingle()) as RestockPlanSettingsRow | null
  if (!row) throw new Error("The restock plan settings are missing")
  return row
}

/**
 * Those on the way, those received since the plan keeps bills, those that arrived before and were marked received since,
 * or the ones given.
 */
async function loadShipments(supabase: Supabase, which: "in transit" | "received" | "received late" | string[]) {
  const query = supabase
    .from("inventory_purchase_batches")
    .select("id, order_date, arrival_date, arrival_processed_at, shipping_mode, restock_status")
  const chosen =
    which === "in transit" ? query.eq("restock_status", "in_transit")
    : which === "received" ? query.eq("restock_status", "arrived").gte("arrival_date", BILLS_KEPT_SINCE)
    : which === "received late" ?
      query.eq("restock_status", "arrived").lt("arrival_date", BILLS_KEPT_SINCE).gte("arrival_processed_at", BILLS_KEPT_FROM)
    : query.in("id", which)
  const batches = must(await chosen.order("order_date")) as {
    id: string; order_date: string; arrival_date: string | null; arrival_processed_at: string | null; shipping_mode: ShippingMode | null; restock_status: RestockStatus
  }[]
  const items = must(
    await supabase
      .from("inventory_purchase_batch_items")
      .select("batch_id, sku, quantity")
      .in("batch_id", batches.map((batch) => batch.id))
  ) as { batch_id: string; sku: string; quantity: number }[]
  return batches.map((batch) => ({
    batchId: batch.id,
    orderDate: batch.order_date,
    arrivedOn: batch.restock_status === "arrived" ? batch.arrival_date : null,
    receivedOn: batch.arrival_processed_at ? jakartaDate(new Date(batch.arrival_processed_at)) : null,
    shippingMode: batch.shipping_mode ?? null,
    items: items.filter((item) => item.batch_id === batch.id).map(({ sku, quantity }) => ({ sku, quantity: Number(quantity) })),
  }))
}

const toPayment = (row: RestockPaymentRow): Payment => ({
  id: row.id,
  batchId: row.batch_id,
  kind: row.kind,
  invoice: row.invoice,
  amount: Number(row.amount),
  dueOn: row.due_on,
  paidOn: row.paid_on,
  inBalanceAt: row.in_balance_at,
  expenseRef: row.expense_ref,
  pocketTick: row.pocket_tick,
  isEstimate: row.is_estimate,
  note: row.note,
  forwarder: row.forwarder,
  expectedAmount: row.expected_amount === null ? null : Number(row.expected_amount),
  isDisputed: row.is_disputed,
  boxes: row.boxes,
})

/**
 * Payments the balance shows, newest first, for as long as a wrong mark may need undoing. With finance's: those found in
 * expenses it still reads, and any set by hand, because no reading ever corrects that.
 */
function shownByBalance(payments: Payment[], today: string, source: BalanceSource): Payment[] {
  if (source === "pocket") {
    const from = expensesReadSince(today)
    return payments
      .filter((payment) => isTakenOff(payment, source))
      .filter(({ pocketTick, paidOn, expenseRef }) =>
        // A reference starts with its day.
        pocketTick === true || (paidOn !== null && paidOn >= from) || (expenseRef !== null && expenseRef.slice(0, 10) >= from))
      .sort((a, b) => (b.paidOn ?? "").localeCompare(a.paidOn ?? ""))
  }
  const from = addDays(today, -RECENTLY_IN_BALANCE_DAYS)
  return payments
    .flatMap((payment) => (payment.inBalanceAt === null ? [] : [{ payment, at: new Date(payment.inBalanceAt) }]))
    .filter(({ at }) => jakartaDate(at) >= from)
    // A typed balance marks many at once.
    .sort((a, b) => b.at.getTime() - a.at.getTime() || (b.payment.paidOn ?? "").localeCompare(a.payment.paidOn ?? ""))
    .map(({ payment }) => payment)
}

export async function getRestockPlan(now: Date): Promise<RestockPlanData> {
  const supabase = await createClient()
  const today = jakartaDate(now)
  const yesterday = addDays(today, -1)

  const [settings, planRows, closureRows, paymentRows, productList, kitRows, orders, shipments, received, receivedLate, pocket, rateRows] =
    await Promise.all([
      loadSettings(supabase),
      supabase.from("restock_plan_products").select("*").order("sku"),
      supabase.from("restock_closures").select("*").order("start_date"),
      fetchAllRows<RestockPaymentRow>(() => supabase.from("restock_payments").select("*").order("due_on").order("id")),
      supabase.from("products").select("sku, name, variant, cost_per_unit, status, is_bundle"),
      supabase.from("bundle_compositions").select("bundle_sku, component_sku, quantity"),
      loadPaidOrders(supabase, addDays(today, -OLD_PRICE_DAYS), today),
      loadShipments(supabase, "in transit"),
      loadShipments(supabase, "received"),
      loadShipments(supabase, "received late"),
      loadPocket(supabase),
      supabase.from("restock_freight_rates").select("*").order("forwarder").order("category"),
    ])
  const productRows = must(planRows) as RestockPlanProductRow[]
  const closures = must(closureRows) as RestockClosureRow[]
  const freightRates = must(rateRows) as RestockFreightRateRow[]
  const rates = freightRates.map(toFreightRate)
  const allPayments = must(paymentRows).map(toPayment)
  const products = must(productList) as {
    sku: string; name: string; variant: string | null; cost_per_unit: number | null; status: string; is_bundle: boolean
  }[]
  const kits = (must(kitRows) as { bundle_sku: string; component_sku: string; quantity: number }[]).map((row) => ({
    bundle: row.bundle_sku,
    sku: row.component_sku,
    quantity: Number(row.quantity),
  }))

  const planned = productRows.filter((row) => row.is_planned)
  const active = products.filter((product) => product.status === "active" && !product.is_bundle).map(({ sku }) => sku)
  const skus = [...new Set([...planned.map((row) => row.sku), ...active])]
  const balance = chosenBalance(settings, pocket, today)
  const source = balance?.source ?? null
  const payments = allPayments.filter((payment) => !isTakenOff(payment, source))
  const recentlyInBalance = shownByBalance(allPayments, today, source)
  const tickedByTyping = tickedByBalance(allPayments, today)
  const billedIds = [...new Set([...payments, ...recentlyInBalance, ...tickedByTyping].flatMap((payment) => payment.batchId ?? []))]
  const [stockRows, ledger, billed] = await Promise.all([
    supabase.from("stock_on_hand").select("sku, current_stock").in("sku", skus),
    loadLedger(supabase, skus, today),
    loadShipments(supabase, billedIds),
  ])
  const stockBySku = new Map(
    (must(stockRows) as { sku: string; current_stock: number }[]).map((row) => [row.sku, Number(row.current_stock)])
  )
  const ledgerRows = must(ledger)

  // Colours can share a name.
  const names = Object.fromEntries(products.map((p) => [p.sku, productLabel(p.name, p.variant)]))

  // A cost of nothing is no cost: a kit's money could not be split by it.
  const costs = new Map(products.flatMap((p) => (Number(p.cost_per_unit) > 0 ? [[p.sku, Number(p.cost_per_unit)] as const] : [])))
  const pricesSince = (days: number) => {
    const from = addDays(today, -days)
    return netPricePerUnit(orders.filter((order) => order.date >= from), kits, costs)
  }
  const prices = pricesSince(PRICE_DAYS)
  const oldPrices = pricesSince(OLD_PRICE_DAYS)

  const incomingOf = (sku: string): PlanProduct["incoming"] =>
    shipments.flatMap((shipment) => {
      const { expected, late } = expectedArrival(shipment.orderDate, settings.lead_days, today)
      return shipment.items.filter((item) => item.sku === sku).map(({ quantity }) => ({ date: expected, quantity, late }))
    })
  const dailySalesOf = (sku: string, stock: number) => {
    const recent = recentSales(ledgerRows, sku, stock, today)
    return recent.inStockDays >= MIN_IN_STOCK_DAYS ? recent.daily : usualDaily(ledgerRows, sku, stock, today)
  }
  const priceOf = (sku: string) => prices.get(sku) ?? oldPrices.get(sku)
  const profitOf = ({ supplier_cost, packaging_cost }: RestockPlanProductRow, price: number, freightCost: number) =>
    Math.round(price - Number(supplier_cost) - Number(packaging_cost) - freightCost)

  const planProducts: PlanProduct[] = []
  const skipped: RestockPlanData["skipped"] = []
  for (const row of planned) {
    const { sku } = row
    const name = names[sku]
    const stock = stockBySku.get(sku)
    if (name === undefined || stock === undefined) throw new Error(`No product or stock count for ${sku}`)

    const freightProduct = toFreightProduct(row, names)
    const box = freightBox(freightProduct, settings.default_forwarder, rates)
    const freightCost = freightPerUnit(freightProduct, settings.default_forwarder, rates)
    if (row.supplier_cost === null || row.packaging_cost === null || box === null || freightCost === null) {
      skipped.push({ sku, name, why: "no cost" })
      continue
    }
    const dailySales = dailySalesOf(sku, stock)
    const price = priceOf(sku)
    if (dailySales <= 0 || price === undefined) {
      skipped.push({ sku, name, why: "no sales" })
      continue
    }
    const profitPerUnit = profitOf(row, price, freightCost)
    if (profitPerUnit <= 0) {
      skipped.push({ sku, name, why: "sells below cost" })
      continue
    }
    planProducts.push({
      sku,
      name,
      stock: Math.max(0, stock),
      dailySales,
      profitPerUnit,
      supplierCost: Number(row.supplier_cost),
      packagingCost: Number(row.packaging_cost),
      freightBox: box,
      cartonSize: row.carton_size,
      minQuantity: row.min_quantity,
      incoming: incomingOf(sku),
    })
  }

  const soldSince = addDays(today, -SOLD_LATELY_DAYS)
  const soldLately = new Set(ledgerRows.filter((row) => row.movement_type === "OUT_SALE" && row.entry_date >= soldSince).map(({ sku }) => sku))
  const shown = active
    .filter((sku) => !planProducts.some((product) => product.sku === sku))
    .map((sku) => {
      const counted = stockBySku.get(sku)
      if (counted === undefined) throw new Error(`No stock count for ${sku}`)
      return {
        sku, name: names[sku], stock: Math.max(0, counted), dailySales: dailySalesOf(sku, counted),
        incoming: incomingOf(sku).filter(({ quantity }) => quantity > 0),
      }
    })
    .filter(({ sku, stock, incoming }) => stock > 0 || incoming.length > 0 || soldLately.has(sku))
    .sort((a, b) => a.sku.localeCompare(b.sku))
  const histories = await loadHistories(supabase, shown.filter(({ dailySales }) => dailySales <= 0).map(({ sku }) => sku))
  const others = shown.map((product): OtherProduct => {
    const { sku, dailySales } = product
    const row = productRows.find((other) => other.sku === sku) ?? null
    const freightCost = row && freightPerUnit(toFreightProduct(row, names), settings.default_forwarder, rates)
    const price = priceOf(sku)
    const whyNot = whyNoOrders(row, {
      dailySales,
      profitPerUnit: row === null || freightCost === null || price === undefined ? null : profitOf(row, price, freightCost),
      forwarder: settings.default_forwarder,
      rates,
    })
    // Else the plan would have it.
    if (whyNot === null) throw new Error(`${sku} is in no plan, and nothing says why`)
    return { ...product, history: histories.get(sku) ?? "sold", whyNot }
  })

  const sharePercent = pocket?.sharePercent ?? settings.share_percent
  const budgetPerDay = (dailyIncome(orders, addDays(today, -INCOME_DAYS), yesterday) * sharePercent) / 100
  const rhythm = {
    next: settings.next_transfer_on,
    everyDays: settings.transfer_every_days,
    dailyIncome: budgetPerDay,
    days: CASH_DAYS,
  }

  const income = pocket && source === "pocket" ? expectedSplits({ today, pocket, dailyIncome: budgetPerDay, days: CASH_DAYS }) : null
  const split = income?.splits.at(0)

  const input: PlanInput | null = balance && {
    today,
    products: planProducts,
    balance: balance.amount,
    minBalance: Number(settings.min_balance),
    transfers: income?.splits ?? upcomingTransfers({ ...rhythm, today }),
    payments: openPayments(payments, today, source),
    closures: closures.map(toClosure),
    leadDays: settings.lead_days,
    slowLeadDays: settings.slow_lead_days,
    targetDays: settings.target_days,
    stopDaysBefore: settings.stop_days_before,
    packagingDays: settings.packaging_days,
    freightDays: settings.freight_days,
  }

  const billCosts: Costs = { rows: productRows, rates: freightRates, names }
  const unbilled = (kind: "packaging" | "freight") =>
    withoutBill(kind, [...receivedLate, ...received, ...shipments], allPayments, settings.default_forwarder, billCosts)
  const shipmentOf = new Map(billed.map((shipment) => [shipment.batchId, shipment]))

  return {
    input,
    suggested: input && planRestock(input),
    balance,
    pocket,
    isOldReading: isOldReading(pocket, now),
    sharePercent,
    monthlyBudget: Math.round(budgetPerDay * 30),
    // As seen from yesterday, so that a transfer due today is still listed.
    nextTransfer: upcomingTransfers({ ...rhythm, today: yesterday })[0] ?? null,
    nextSplit: split ? { ...split, counted: pocket && split.date === pocket.nextSplitOn ? pocket.nextSplitAmount : null } : null,
    missedSplitOn: income?.missedOn ?? null,
    payments,
    recentlyInBalance,
    tickedByTyping,
    settings,
    productRows,
    freightRates,
    closures,
    skipped,
    others,
    shipmentsWithoutPackaging: unbilled("packaging"),
    shipmentsWithoutFreight: unbilled("freight"),
    shipmentsWithoutSupplierPayment: withoutSupplierPayment(shipments, allPayments, unpaidSince(balance, settings.manual_balance_on)),
    notUpdated: Object.fromEntries(
      payments.flatMap((payment) => {
        const shipment = payment.batchId === null ? undefined : shipmentOf.get(payment.batchId)
        const why = shipment && notUpdated(payment, shipment, settings.default_forwarder, billCosts, source)
        return why ? [[payment.id, why]] : []
      })
    ),
    shipments: Object.fromEntries(billed.map(({ batchId, orderDate, shippingMode, items }) => [batchId, { orderDate, shippingMode, items }])),
    names,
  }
}
