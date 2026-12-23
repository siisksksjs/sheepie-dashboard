/** The three bills of a shipment: what each comes to and when it is due. Pure. */
import { addDays } from "@/lib/grow/dates"
import { expectedArrival } from "@/lib/grow/forecast"
import type { RestockFreightRateRow, RestockPlanProductRow, RestockPlanSettingsRow, ShippingMode } from "@/lib/types/database.types"

import { freightCost, missingFreight, wholeRupiah, type FreightProduct, type FreightRate, type FreightResult, type PackedBox } from "./freight"
import { billGap, isTakenOff, reservedAmount, type BalanceSource, type Payment } from "./plan-money"

export type BillKind = "supplier" | "packaging" | "freight"
type Item = { sku: string; quantity: number }
/** A shipment without a mode is priced as sea: a bill too many hides no money, one too few does. */
export type Goods = { items: Item[]; shippingMode: ShippingMode | null }
export type CostRow = Omit<RestockPlanProductRow, "is_planned" | "carton_size" | "min_quantity" | "costs_checked_on">
/** `names` by SKU, for the sentences that say what is missing. */
export type Costs = { rows: CostRow[]; rates: Omit<RestockFreightRateRow, "id">[]; names: Record<string, string> }

/** An estimate this much too low, in rupiah, is only rounded differently. */
const ROUNDING = 1_000

const AIR_FREIGHT = "Air freight is not calculated. Type the forwarder's bill"

/**
 * The plan's starting bills are as of this day. What a shipment that landed before it still owed is among
 * them, and the rest of it was paid.
 */
export const BILLS_KEPT_SINCE = "2026-12-22"

export function toFreightProduct(row: CostRow, names: Record<string, string>): FreightProduct {
  const { box_pieces: pieces, box_length_cm: length, box_width_cm: width, box_height_cm: height } = row
  return {
    sku: row.sku,
    name: names[row.sku] ?? row.sku,
    category: row.freight_category,
    box:
      pieces === null || length === null || width === null || height === null
        ? null
        : { pieces, lengthCm: Number(length), widthCm: Number(width), heightCm: Number(height) },
    boxVaries: row.box_varies,
    shipsInside: row.ships_inside,
  }
}

export const toFreightRate = (row: Omit<RestockFreightRateRow, "id">): FreightRate => ({
  forwarder: row.forwarder, category: row.category, ratePerM3: Number(row.rate_per_m3),
})

function perPiece(items: Item[], { rows, names }: Costs, key: "supplier_cost" | "packaging_cost", what: string): FreightResult {
  const missing = new Set<string>()
  let total = 0
  for (const { sku, quantity } of items) {
    const cost = rows.find((row) => row.sku === sku)?.[key] ?? null
    if (cost === null) missing.add(`${names[sku] ?? sku} has no ${what} cost`)
    else total += quantity * Number(cost)
  }
  return missing.size > 0 ? { amount: null, missing: [...missing] } : { amount: wholeRupiah(total) }
}

/** What the plan cannot do without and does not know of a product, in plain sentences. */
export function missingCosts(row: CostRow, { rates, names }: Costs, forwarder: string): string[] {
  const name = names[row.sku] ?? row.sku
  return [
    ...(row.supplier_cost === null ? [`${name} has no supplier cost`] : []),
    ...(row.packaging_cost === null ? [`${name} has no packaging cost`] : []),
    ...missingFreight(toFreightProduct(row, names), forwarder, rates.map(toFreightRate)),
  ]
}

/** The products of a shipment. One without a row has no box either, but it does have a name. */
export function goodsProducts(items: Item[], { rows, names }: Pick<Costs, "rows" | "names">): FreightProduct[] {
  return [...new Set(items.map(({ sku }) => sku))].map((sku) => {
    const row = rows.find((other) => other.sku === sku)
    return row
      ? toFreightProduct(row, names)
      : { sku, name: names[sku] ?? sku, category: null, box: null, boxVaries: false, shipsInside: false }
  })
}

/** An amount is null when any item's cost is unknown: part of a bill would pass for all of it. */
export function billAmounts(
  { items, shippingMode }: Goods, forwarder: string, costs: Costs, packed?: PackedBox[] | null,
): Record<BillKind, FreightResult> {
  return {
    supplier: perPiece(items, costs, "supplier_cost", "supplier"),
    packaging: perPiece(items, costs, "packaging_cost", "packaging"),
    // The rates are for sea.
    freight:
      shippingMode === "air"
        ? { amount: null, missing: [AIR_FREIGHT] }
        : freightCost(items, forwarder, goodsProducts(items, costs), costs.rates.map(toFreightRate), packed ?? []),
  }
}

/** What the costs known now give for a bill that has no amount yet. Null when they do not give one. */
export const calculatedBill = (kind: BillKind, goods: Goods, forwarder: string, costs: Costs): number | null =>
  billAmounts(goods, forwarder, costs)[kind].amount || null

/** The pieces of each product, whatever lines they are in. */
export function piecesOf({ items }: Pick<Goods, "items">): Map<string, number> {
  const pieces = new Map<string, number>()
  for (const { sku, quantity } of items) pieces.set(sku, (pieces.get(sku) ?? 0) + quantity)
  return pieces
}

/** One without a mode is priced as sea. */
export const sameWay = (a: Goods, b: Goods) => (a.shippingMode ?? "sea") === (b.shippingMode ?? "sea")

/**
 * What one part of a shipment costs more after an edit, at today's prices: for a bill that keeps its amount. Never below
 * 0, and null when it is not known. What was paid says nothing of it, because prices differ from the list.
 */
export function billGrowth(kind: BillKind, before: Goods, after: Goods, forwarder: string, costs: Costs): FreightResult {
  const [old, now] = [piecesOf(before), piecesOf(after)]
  const changes = [...new Set([...now.keys(), ...old.keys()])]
    .map((sku) => ({ sku, quantity: (now.get(sku) ?? 0) - (old.get(sku) ?? 0) }))
    .filter(({ quantity }) => quantity !== 0)
  const isMore = changes.some(({ quantity }) => quantity > 0)
  if (kind !== "freight") {
    if (!isMore) return { amount: 0 }
    // Only what changed: a product without a cost that stays as it was does not matter.
    const growth = billAmounts({ items: changes, shippingMode: null }, forwarder, costs)[kind]
    return growth.amount === null ? growth : { amount: Math.max(0, growth.amount) }
  }
  if (!isMore && sameWay(before, after)) return { amount: 0 }
  const [was, is] = [before, after].map((goods) => billAmounts(goods, forwarder, costs).freight)
  if (was.amount === null || is.amount === null) return { amount: null, missing: [...new Set([...(is.missing ?? []), ...(was.missing ?? [])])] }
  return { amount: Math.max(0, is.amount - was.amount) }
}

/**
 * What a payment leaves open of a bill, once it is more than 5% short of the amount that was expected. Of a disputed one
 * that is up to the higher amount, which the plan reserves. Null when it is not, and when only a paid amount is corrected.
 */
export function restAfter(
  bill: Pick<Payment, "amount" | "isEstimate" | "paidOn" | "expectedAmount" | "isDisputed">, amount: number, paidOn: string | null,
): number | null {
  if (paidOn === null || !(amount > 0) || (!bill.isEstimate && bill.paidOn !== null)) return null
  // Times 100 and 95, so that exactly 5% is not lost to rounding.
  return amount * 100 < bill.amount * 95 ? reservedAmount(bill) - amount : null
}

type Days = Pick<RestockPlanSettingsRow, "lead_days" | "packaging_days" | "freight_days">

/** The supplier is paid on the order date. `arrivedOn` is null while the shipment is on its way. */
export function billDates(
  orderDate: string, days: Days, today: string, arrivedOn: string | null = null,
): { packaging: string; freight: string } {
  const lands = arrivedOn ?? expectedArrival(orderDate, days.lead_days, today).expected
  const packed = addDays(orderDate, days.packaging_days)
  return { packaging: packed < lands ? packed : lands, freight: addDays(lands, days.freight_days) }
}

type Sent = {
  batchId: string; orderDate: string; items: Item[]
  /** Null while it is on its way. */
  arrivedOn: string | null
  /** The day it was marked received, which may be long after. Null when that was not stored yet. */
  receivedOn?: string | null
}
/** `missing` says what its amount could not be worked out from; empty when only the bill itself is missing. */
export type UnbilledShipment = Sent & Goods & { missing: string[] }

/** The shipments whose packaging or freight is in no payment. Receiving one does not pay its bills, so it stays. */
export function withoutBill(
  kind: "packaging" | "freight", shipments: (Sent & Goods)[], payments: Pick<Payment, "kind" | "batchId">[], defaultForwarder: string, costs: Costs,
): UnbilledShipment[] {
  return shipments.flatMap(({ batchId, orderDate, arrivedOn, receivedOn = null, ...goods }) => {
    // Marked received only since then, it was still on its way for the plan.
    const isOld = arrivedOn !== null && arrivedOn < BILLS_KEPT_SINCE && (receivedOn === null || receivedOn < BILLS_KEPT_SINCE)
    if (isOld) return []
    if (payments.some((payment) => payment.kind === kind && payment.batchId === batchId)) return []
    const { amount, missing = [] } = billAmounts(goods, defaultForwarder, costs)[kind]
    // Known to cost nothing: there is no bill to ask for.
    return amount === 0 ? [] : [{ batchId, orderDate, arrivedOn, items: goods.items, shippingMode: goods.shippingMode, missing }]
  })
}

/**
 * Why an estimate may be wrong: something is not known, or the costs `now` give more. One already paid is only
 * to be checked, because today's costs are for the next order.
 */
export type NotUpdated =
  | { missing: string[]; now?: undefined; checkPaid?: undefined }
  | { now: number; missing?: undefined; checkPaid?: undefined }
  | { checkPaid: true; missing?: undefined; now?: undefined }

/**
 * Null for an estimate that is as it should be, and for an amount that no longer follows the costs. Without the
 * second reason the first would vanish once a cost is filled in, while the amount is still the old one.
 */
export function notUpdated(payment: Payment, goods: Goods, defaultForwarder: string, costs: Costs, source: BalanceSource): NotUpdated | null {
  const { kind, amount, paidOn } = payment
  if (kind === "other" || !payment.isEstimate || payment.isDisputed || isTakenOff(payment, source)) return null
  if (kind !== "supplier" && paidOn !== null) return null
  // Boxes that were typed belong to the price of their day.
  if (kind === "freight" && payment.boxes?.length && payment.expectedAmount !== null) return null
  const result = billAmounts(goods, payment.forwarder ?? defaultForwarder, costs, payment.boxes)[kind]
  if (result.amount !== null && result.amount <= amount + ROUNDING) return null
  if (paidOn !== null) return { checkPaid: true }
  return result.amount === null ? { missing: result.missing } : { now: result.amount }
}

/** A freight bill beside its calculation. */
export type FreightCheck = {
  forwarder: string
  calculated: number | null
  /** Null while the amount is only an estimate. */
  billed: number | null
  /** Billed less calculated, when that is over 5%. */
  gap: number | null
  /** Why it cannot be calculated now. `calculated` may still be known from before. */
  unknown: string[]
}

const SEVERAL_BILLS = "This shipment has more than one freight bill"

/** What the forwarder should ask for one bill. `isShared`: the shipment has other freight bills too. */
export function billFreight(
  payment: Pick<Payment, "boxes">, goods: Goods | undefined, forwarder: string, costs: Costs, isShared: boolean,
): FreightResult {
  if (!goods) return { amount: null, missing: ["The bill belongs to no shipment"] }
  if (isShared) return { amount: null, missing: [SEVERAL_BILLS] }
  const freight = billAmounts(goods, forwarder, costs, payment.boxes).freight
  return freight.amount === 0 ? { amount: null, missing: ["The shipment has no pieces"] } : freight
}

/**
 * An unpaid freight bill once it goes to another forwarder, who should ask `calculated`. Only an estimate takes that
 * over, and only when it is known: otherwise its money stays set aside.
 */
export const withForwarder = (
  { amount, isEstimate, isDisputed }: Pick<Payment, "amount" | "isEstimate" | "isDisputed">, calculated: number | null,
): Pick<Payment, "amount" | "expectedAmount"> => ({
  amount: isEstimate && !isDisputed && calculated !== null ? calculated : amount, expectedAmount: calculated,
})

export function freightCheck(
  payment: Payment, goods: Goods | undefined, defaultForwarder: string, costs: Costs, isShared = false,
): FreightCheck {
  const forwarder = payment.forwarder ?? defaultForwarder
  const unknown = goods ? billFreight(payment, goods, forwarder, costs, isShared).missing ?? [] : []
  // A bill by air is not to be held against a price by sea.
  const calculated = goods?.shippingMode === "air" ? null : payment.expectedAmount
  const billed = payment.isEstimate ? null : payment.amount
  return { forwarder, calculated, billed, gap: billed === null ? null : billGap(billed, calculated), unknown }
}
