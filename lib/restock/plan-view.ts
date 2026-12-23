/** Picks from a restock plan what the page shows. Pure. */
import { addDays, daysInclusive } from "@/lib/grow/dates"
import type { RestockClosureRow, RestockPlanProductRow, ShippingMode } from "@/lib/types/database.types"

import {
  lastCountedDate, lastOrderDate, nearestQuantities, planMonths,
  type Closure, type PlanInput, type PlanMonth, type PlannedOrder, type PlanProduct, type PlanResult,
} from "./plan"
import { freightPerUnit, missingFreight, type FreightProduct, type FreightRate } from "./freight"
import { sameName } from "./freight-rates"
import type { NotUpdated } from "./plan-bills"
import { boxNumber, nameText, parseFreightBill, whole, type PlanProductInput } from "./plan-forms"
import { isTakenOff, reservedAmount, type BalanceSource, type Payment } from "./plan-money"
import type { RestockPlanData } from "./plan-query"
import { countedText, missingText, rupiahText } from "./plan-text"

const MONTHS_SHOWN = 4
const COSTS_FRESH_DAYS = 90

type Items = { sku: string; quantity: number }[]

export type PlanEvent = { date: string } & (
  | { type: "closure"; closure: Closure }
  /** `freightAmount` is null when freight is paid later, and for a shipment already on its way: its bills are listed by themselves. `isGuess`: it is overdue. */
  | { type: "delivery"; items: Items; freightAmount: number | null; isGuess?: boolean }
  /** A planned order's packaging, or its freight if that is not paid on landing. */
  | { type: "cost"; part: "packaging" | "freight"; items: Items; amount: number }
  | { type: "bills"; amount: number }
  /** Everything that leaves today, listed in the card's payments. */
  | { type: "due"; amount: number }
  /** `index` counts in the plan's orders; `lastBefore` is the closure this is the last order day before. */
  | { type: "order"; index: number; lastBefore: string | null }
)
/** `to` is null when nothing in the plan ends it. */
export type ShownStockout = { sku: string; from: string; to: string | null }
export type ShownMonth = Omit<PlanMonth, "orders"> & { events: PlanEvent[] }

export const toClosure = (row: RestockClosureRow): Closure => ({
  name: row.name,
  start: row.start_date,
  end: row.end_date,
  kind: row.kind,
  upliftPercent: row.uplift_percent,
  confirmed: row.is_confirmed,
})

const lastDayOf = (month: string) => {
  const [year, number] = month.split("-").map(Number)
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)
}

function sumByDate(moves: { date: string; amount: number }[]): Map<string, number> {
  const sums = new Map<string, number>()
  for (const { date, amount } of moves) sums.set(date, (sums.get(date) ?? 0) + amount)
  return sums
}

/** The day goods land in the plan: what is due by today counts from tomorrow. */
export function landsOn(expected: string, today: string): string {
  const tomorrow = addDays(today, 1)
  return expected < tomorrow ? tomorrow : expected
}

function planEvents(input: PlanInput, result: PlanResult): PlanEvent[] {
  const { today, closures, products, payments, stopDaysBefore } = input
  const landing: { date: string; isGuess?: boolean; items: Items }[] = []
  for (const { sku, incoming } of products) {
    for (const { date: expected, quantity, late } of incoming) {
      const date = landsOn(expected, today)
      const same = landing.find((other) => other.date === date && Boolean(other.isGuess) === Boolean(late))
      if (same) same.items.push({ sku, quantity })
      else landing.push({ date, isGuess: late || undefined, items: [{ sku, quantity }] })
    }
  }
  const dueNow = payments.filter(({ date }) => date <= today).reduce((sum, { amount }) => sum + amount, 0)
  const events: PlanEvent[] = [
    ...(dueNow > 0 ? [{ type: "due" as const, date: today, amount: dueNow }] : []),
    // One that has already begun belongs to today.
    ...closures
      .filter((closure) => closure.end >= today)
      .map((closure) => ({ type: "closure" as const, date: closure.start < today ? today : closure.start, closure })),
    ...landing.map((goods) => ({ type: "delivery" as const, ...goods, freightAmount: null })),
    ...result.orders.flatMap(({ sku, quantity, arrivesOn, packagingAmount, packagingOn, freightAmount, freightOn }): PlanEvent[] => {
      const items = [{ sku, quantity }]
      const onLanding = freightOn === arrivesOn
      return [
        { type: "cost", date: packagingOn, part: "packaging", items, amount: packagingAmount },
        { type: "delivery", date: arrivesOn, items, freightAmount: onLanding ? freightAmount : null },
        ...(onLanding ? [] : [{ type: "cost" as const, date: freightOn, part: "freight" as const, items, amount: freightAmount }]),
      ]
    }),
    // What is due today is the one line above.
    ...[...sumByDate(payments.filter(({ date }) => date > today))].map(([date, amount]) => ({ type: "bills" as const, date, amount })),
    ...result.orders.map(({ date }, index) => ({
      type: "order" as const,
      date,
      index,
      lastBefore: closures.find((c) => c.kind === "supplier_closed" && addDays(c.start, -stopDaysBefore - 1) === date)?.name ?? null,
    })),
  ]
  return events.sort((a, b) => a.date.localeCompare(b.date))
}

/** The next whole months. One the plan only partly covers is left out: its closing balance would look like free cash. */
export function shownMonths(input: PlanInput, result: PlanResult): ShownMonth[] {
  const events = planEvents(input, result)
  return planMonths(input, result)
    .filter(({ month }) => lastDayOf(month) <= lastOrderDate(input.today))
    .slice(0, MONTHS_SHOWN)
    .map(({ month, opening, budgetIn, toPay, closing }) => ({
      month, opening, budgetIn, toPay, closing, events: events.filter(({ date }) => date.startsWith(month)),
    }))
}

/** Those that begin while an order may still be placed. */
export function shownStockouts(
  input: { today: string; products: Pick<PlanProduct, "sku" | "incoming">[] }, result: Pick<PlanResult, "stockouts" | "orders">,
): ShownStockout[] {
  const lastCounted = lastCountedDate(input.today)
  // The planner stops counting there, but goods can still land later.
  const endAfter = (sku: string): string | null => {
    const incoming = input.products.find((p) => p.sku === sku)?.incoming ?? []
    const landing = [
      ...incoming.filter(({ quantity }) => quantity > 0).map(({ date }) => date),
      ...result.orders.filter((order) => order.sku === sku).map(({ arrivesOn }) => arrivesOn),
    ].filter((date) => date > lastCounted)
    return landing.length === 0 ? null : addDays(landing.sort()[0], -1)
  }
  return result.stockouts
    .filter(({ from }) => from <= lastOrderDate(input.today))
    .map(({ sku, from, to }) => ({ sku, from, to: to < lastCounted ? to : endAfter(sku) }))
}

/** How far the account goes under its minimum once an order is paid, and when it is lowest. */
export function orderShortfall(result: PlanResult, order: PlannedOrder, minBalance: number): { amount: number; date: string } | null {
  const after = result.balances.filter(({ date }) => date >= order.date)
  const lowest = after.reduce((low, day) => (day.balance < low.balance ? day : low))
  const amount = minBalance - lowest.balance
  return amount > 0.001 ? { amount, date: lowest.date } : null
}

/** A typed quantity if it can be ordered, else the nearest ones that can. */
export function typedQuantity(product: PlanProduct, text: string): { quantity: number | null; choices: number[] } {
  const typed = text.trim() === "" ? NaN : Number(text)
  const choices = nearestQuantities(product, typed)
  if (choices.length === 0) return { quantity: typed, choices }
  // The planner takes any decimal as too few.
  const carton = Math.max(1, product.cartonSize)
  const below = Math.floor(typed / carton) * carton
  if (!Number.isInteger(typed) && below >= choices[0]) return { quantity: null, choices: [below, below + carton] }
  return { quantity: null, choices }
}

type Entry = {
  /** What the field says. Null: the suggestion. */
  typed: { key: string; text: string } | null
  /** The last valid quantity, which the plan is built on. Null: the suggestion. */
  tried: { key: string; quantity: number } | null
}

/**
 * Which quantity applies to the next order. `key` names that order. An entry for another order, or one that equals
 * the suggestion, is dropped for good: the card then follows the next suggestion.
 */
export function settleQuantity(entry: Entry, key: string, product: PlanProduct, suggested: number): Entry & { text: string; quantity: number } {
  const own = (e: { key: string } | null, quantity: number | null) => e !== null && e.key === key && quantity !== suggested
  const typed = entry.typed && own(entry.typed, typedQuantity(product, entry.typed.text).quantity) ? entry.typed : null
  const triedQuantity = entry.tried && typedQuantity(product, String(entry.tried.quantity)).quantity
  const tried = triedQuantity !== null && own(entry.tried, triedQuantity) ? entry.tried : null
  return { typed, tried, text: typed?.text ?? String(suggested), quantity: tried?.quantity ?? suggested }
}

const total = (payments: Payment[]) => ({ count: payments.length, amount: payments.reduce((sum, p) => sum + reservedAmount(p), 0) })

/** The notices of one shipment that were not dismissed. An older one may be the only word of money still to add. */
export const addNotice = (unread: string[], notice: string | undefined): string[] => (notice ? [...unread, notice] : unread)

/** How many bills the plan knows of without an amount, so that it cannot count them. */
export const uncountedBills = (
  plan: Record<"shipmentsWithoutSupplierPayment" | "shipmentsWithoutPackaging" | "shipmentsWithoutFreight", unknown[]>,
): number => plan.shipmentsWithoutSupplierPayment.length + plan.shipmentsWithoutPackaging.length + plan.shipmentsWithoutFreight.length

/**
 * Payments the balance in use does not show: due by today, already paid, and still to come. `kept` are the paid ones
 * that he said finance did not take off, which no reading will find.
 */
export function billsNow(payments: Payment[], today: string, source: BalanceSource) {
  const open = payments.filter((p) => !isTakenOff(p, source))
  const unpaid = open.filter((p) => p.paidOn === null)
  const paid = open.filter((p) => p.paidOn !== null)
  const isKept = (p: Payment) => source === "pocket" && p.pocketTick === false
  const later = unpaid.filter((p) => p.dueOn > today)
  const byDate = sumByDate(later.map((p) => ({ date: p.dueOn, amount: reservedAmount(p) })))
  const nextDate = [...byDate.keys()].sort()[0]
  return {
    due: total(unpaid.filter((p) => p.dueOn <= today)),
    sent: total(paid.filter((p) => !isKept(p))),
    kept: total(paid.filter(isKept)),
    later: total(later),
    next: nextDate === undefined ? null : { date: nextDate, amount: byDate.get(nextDate)! },
  }
}

export function needsNextYearHolidays(closures: Pick<RestockClosureRow, "kind" | "start_date">[], today: string): boolean {
  const nextYear = String(Number(today.slice(0, 4)) + 1)
  return today.slice(5, 7) >= "11" && !closures.some((c) => c.kind === "supplier_closed" && c.start_date.startsWith(nextYear))
}

/** SKUs of planned products whose costs are old enough to look at again. One without costs is asked for them anyway. */
export function staleCosts(
  rows: Pick<RestockPlanProductRow, "sku" | "is_planned" | "supplier_cost" | "packaging_cost" | "costs_checked_on">[], today: string,
): string[] {
  return rows
    .filter((row) => row.is_planned && row.supplier_cost !== null && row.packaging_cost !== null)
    .filter((row) => daysInclusive(row.costs_checked_on, today) - 1 > COSTS_FRESH_DAYS)
    .map((row) => row.sku)
}

/** The freight of one piece while its box is being typed, or what is still missing. */
export function typedFreight(
  form: Pick<PlanProductInput, "category" | "boxPieces" | "boxLength" | "boxWidth" | "boxHeight" | "boxVaries">,
  product: FreightProduct, forwarder: string, rates: FreightRate[],
): { perPiece: number; missing: null } | { perPiece: null; missing: string } {
  const name = nameText(form.category)
  const pieces = whole(form.boxPieces, 1, Number.MAX_SAFE_INTEGER)
  const [lengthCm, widthCm, heightCm] = [form.boxLength, form.boxWidth, form.boxHeight].map(boxNumber)
  const typed: FreightProduct = {
    ...product,
    category: name && sameName(name, rates.map((rate) => rate.category)),
    box: pieces && lengthCm && widthCm && heightCm ? { pieces, lengthCm, widthCm, heightCm } : null,
    boxVaries: form.boxVaries,
  }
  const perPiece = freightPerUnit(typed, forwarder, rates)
  return perPiece === null
    ? { perPiece, missing: missingText(product.name ?? product.sku, missingFreight(typed, forwarder, rates)) }
    : { perPiece, missing: null }
}

/** How an order form starts. By air there is no freight estimate, so that has to be chosen. */
export const startingMode = (mode: ShippingMode | null | undefined): ShippingMode => mode ?? "sea"

export type OrderDate = { date: string; typed: boolean }

/**
 * The order date when the order form opens. In a page left open overnight the old default is yesterday, and a
 * payment dated before the balance counts as already in it.
 */
export const openedOrderDate = (current: OrderDate, today: string): OrderDate =>
  current.typed && current.date !== "" ? current : { date: today, typed: false }

/** What is known of a shipment's freight bill when it is received. */
export type FreightBill =
  /** `notUpdated` says why the amount may be wrong. */
  /** `counted` says which amount the plan counts while the bill is disputed. */
  | { state: "open"; amount: number; isEstimate: boolean; hasInvoice: boolean; notUpdated: NotUpdated | null; counted: string | null }
  | { state: "missing" | "paid" | "several" | "unknown" }

export function freightBill(
  plan: Pick<RestockPlanData, "payments" | "shipmentsWithoutFreight" | "notUpdated"> | null | undefined,
  batchId: string,
): FreightBill {
  if (!plan) return { state: "unknown" }
  if (plan.shipmentsWithoutFreight.some((shipment) => shipment.batchId === batchId)) return { state: "missing" }
  const open = plan.payments.filter((p) => p.batchId === batchId && p.kind === "freight" && p.paidOn === null)
  if (open.length > 1) return { state: "several" }
  if (open.length === 0) return { state: "paid" }
  const [bill] = open
  const { id, amount, isEstimate, invoice } = bill
  return {
    state: "open", amount, isEstimate, hasInvoice: invoice !== null, notUpdated: plan.notUpdated[id] ?? null, counted: countedText(bill),
  }
}

/** The two optional fields of a receipt, or why they cannot be sent. */
export function readFreightBill({ bill, amount, paidOn, dateUnreadable, orderDate, today }: {
  bill: FreightBill
  amount: string
  paidOn: string
  /** A half-typed date reads as empty, so the field has to say so itself. */
  dateUnreadable: boolean
  /** The shipment's. */
  orderDate: string
  today: string
}): { cost: { freight_amount: number | null; freight_paid_on: string | null }; error?: undefined } | { error: string; cost?: undefined } {
  // The fields are not shown, and the action changes nothing.
  if (bill.state === "paid" || bill.state === "several") return { cost: { freight_amount: null, freight_paid_on: null } }
  const typed = rupiahText(amount)
  const parsed = parseFreightBill(typed, paidOn)
  if (typed !== "" && parsed.amount === null) return { error: "Enter the freight amount in whole rupiah, above 0, or leave it empty." }
  if (dateUnreadable || (paidOn !== "" && parsed.paidOn === null)) return { error: "Choose a real paid date, or leave it empty." }
  if (parsed.paidOn !== null && parsed.paidOn > today) return { error: "The paid date cannot be after today." }
  // Catches a mistyped year, which would mark the bill as already in the balance.
  if (parsed.paidOn !== null && parsed.paidOn < orderDate) {
    return { error: "The paid date cannot be before this shipment was ordered." }
  }
  if (bill.state === "missing" && parsed.paidOn !== null && parsed.amount === null) {
    return { error: "Enter the amount you paid. No freight is recorded for this shipment yet." }
  }
  return { cost: { freight_amount: parsed.amount, freight_paid_on: parsed.paidOn } }
}
