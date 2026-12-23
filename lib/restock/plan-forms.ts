/** Checks what the restock page sends, against the limits of the tables. Pure. */
import { addDays } from "@/lib/grow/dates"
import type {
  RestockClosureRow,
  RestockPaymentRow,
  RestockPlanProductRow,
  RestockPlanSettingsRow,
} from "@/lib/types/database.types"

import type { BillKind } from "./plan-bills"

/** A form field: a number, or the text of one. */
export type Amount = number | string

export type PlanSettingsInput = {
  sharePercent: Amount
  minBalance: Amount
  targetDays: Amount
  leadDays: Amount
  slowLeadDays: Amount
  stopDaysBefore: Amount
  nextTransferOn: string
  transferEveryDays: Amount
}
export type PlanProductInput = {
  sku: string
  /** Settings had no row for it when the form was opened. */
  isNew?: boolean
  isPlanned: boolean
  cartonSize: Amount
  minQuantity: Amount
  /** Null or blank: not known. */
  supplierCost: Amount | null
  packagingCost: Amount | null
  /** Null or blank: not known. */
  category: string | null
  /** All four, or none. In centimetres. */
  boxPieces: Amount | null
  boxLength: Amount | null
  boxWidth: Amount | null
  boxHeight: Amount | null
  boxVaries: boolean
}
export type FreightSettingsInput = { defaultForwarder: string; packagingDays: Amount; freightDays: Amount }
export type ClosureInput = {
  id?: string
  name: string
  startDate: string
  endDate: string
  kind: RestockClosureRow["kind"]
  upliftPercent: Amount
  isConfirmed: boolean
}
export type PaymentInput = {
  id?: string
  amount: Amount
  dueOn: string
  paidOn: string | null
  note: string | null
  /** Ties a new bill to a shipment: both or neither. */
  batchId?: string | null
  kind?: BillKind | null
  /** Only of a freight bill. Left out: it stays as it is, or is the usual one. */
  forwarder?: string | null
  /** Ticked: the estimated amount is the one on the bill, or the one that was paid. */
  isBilled?: boolean
  /** His answer when he paid much less than the bill was: whether the rest is still to pay. */
  isRestDue?: boolean
}
/** The shipment a new bill belongs to. */
export type BillShipment = { batchId: string; kind: BillKind }

/** `field` is the one the error belongs to, where the form shows it there. */
export type Parsed<T> = { value: T; error?: undefined; field?: undefined } | { error: string; field?: string; value?: undefined }

/** NUMERIC(14,0) and INTEGER. */
const MAX_RUPIAH = 99_999_999_999_999
const MAX_COUNT = 2_147_483_647
const MAX_NAME = 60
/** A side of a box. More is most likely typed in millimetres. */
const MAX_CM = 500
export const CM_ERROR = "Enter centimetres, up to 500 and with one decimal at most."

/**
 * An older paid date is taken for a mistyped year: it would count the bill as already in the balance
 * and drop it from the plan.
 */
export const oldestPaidDate = (today: string) => addDays(today, -180)
export const PAID_YEAR_ERROR = "Check the year of the paid date."

export const REST_UNANSWERED = "Say whether the rest is still to pay."

const fail = (error: string, field?: string) => (field === undefined ? { error } : { error, field })
const fields = <T>(input: unknown) => (input ?? {}) as { [K in keyof T]?: unknown }

export function whole(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : value
  return typeof number === "number" && Number.isInteger(number) && number >= min && number <= max ? number : null
}

/** Centimetres with one decimal at most, with a dot or a comma. */
export function boxNumber(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : ""
  const size = /^\d{1,3}([.,]\d)?$/.test(text) ? Number(text.replace(",", ".")) : 0
  return size > 0 && size <= MAX_CM ? size : null
}

/** A name without stray spaces; null when it is empty or too long. */
export function nameText(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""
  return name === "" || name.length > MAX_NAME ? null : name
}

/** A day that exists, as YYYY-MM-DD. */
export function day(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  // 30 February would otherwise roll over into March.
  return !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value ? value : null
}

const blank = (value: unknown) => value === null || value === undefined || value === ""
const isId = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""

/** An overdrawn account is below zero. */
export function parseBalance(amount: unknown): Parsed<number> {
  const value = whole(amount, -MAX_RUPIAH, MAX_RUPIAH)
  return value === null ? fail("Enter the balance in whole rupiah, with a minus in front if the account is overdrawn.") : { value: value || 0 }
}

export function parsePlanSettings(input: unknown): Parsed<Partial<RestockPlanSettingsRow>> {
  const form = fields<PlanSettingsInput>(input)
  const share = whole(form.sharePercent, 1, 100)
  if (share === null) return fail("The share for stock must be a whole number from 1 to 100.")
  const minBalance = whole(form.minBalance, 0, MAX_RUPIAH)
  if (minBalance === null) return fail("Enter the lowest balance in whole rupiah, 0 or more.")
  const targetDays = whole(form.targetDays, 14, 180)
  if (targetDays === null) return fail("Days of stock to aim for must be from 14 to 180.")
  const leadDays = whole(form.leadDays, 1, 180)
  if (leadDays === null) return fail("Shipping days must be from 1 to 180.")
  const slowLeadDays = whole(form.slowLeadDays, leadDays, 180)
  if (slowLeadDays === null) return fail("Slow shipping days must be from the usual shipping days to 180.")
  const stopDays = whole(form.stopDaysBefore, 0, 60)
  if (stopDays === null) return fail("Days to stop before a closure must be from 0 to 60.")
  const nextTransfer = day(form.nextTransferOn)
  if (nextTransfer === null) return fail("Choose a real date for the next transfer.")
  const everyDays = whole(form.transferEveryDays, 1, 90)
  if (everyDays === null) return fail("Days between transfers must be from 1 to 90.")

  return {
    value: {
      share_percent: share,
      min_balance: minBalance,
      target_days: targetDays,
      lead_days: leadDays,
      slow_lead_days: slowLeadDays,
      stop_days_before: stopDays,
      next_transfer_on: nextTransfer,
      transfer_every_days: everyDays,
    },
  }
}

export function parseFreightSettings(
  input: unknown,
): Parsed<Pick<RestockPlanSettingsRow, "default_forwarder" | "packaging_days" | "freight_days">> {
  const form = fields<FreightSettingsInput>(input)
  const forwarder = nameText(form.defaultForwarder)
  if (forwarder === null) return fail("Choose your usual forwarder.", "defaultForwarder")
  const packagingDays = whole(form.packagingDays, 0, 180)
  if (packagingDays === null) return fail("Enter whole days, from 0 to 180.", "packagingDays")
  const freightDays = whole(form.freightDays, 0, 180)
  if (freightDays === null) return fail("Enter whole days, from 0 to 180.", "freightDays")
  return { value: { default_forwarder: forwarder, packaging_days: packagingDays, freight_days: freightDays } }
}

const BOX_FIELDS = [["boxPieces", "pieces"], ["boxLength", "length"], ["boxWidth", "width"], ["boxHeight", "height"]] as const

/** Leaves out `ships_inside`, which no form changes. */
export function parsePlanProduct(input: unknown): Parsed<Omit<RestockPlanProductRow, "ships_inside" | "costs_checked_on">> {
  const form = fields<PlanProductInput>(input)
  if (!isId(form.sku)) return fail("Choose a product.")
  if (typeof form.isPlanned !== "boolean") return fail("Say whether to plan this product.")
  const carton = whole(form.cartonSize, 1, MAX_COUNT)
  if (carton === null) return fail("The carton size must be a whole number above 0.", "cartonSize")
  const minimum = whole(form.minQuantity, 1, MAX_COUNT)
  if (minimum === null || minimum % carton !== 0) return fail("The minimum order must be a number of full cartons.", "minQuantity")
  const supplierCost = blank(form.supplierCost) ? null : whole(form.supplierCost, 1, MAX_RUPIAH)
  if (!blank(form.supplierCost) && supplierCost === null) return fail("The supplier cost must be whole rupiah above 0.", "supplierCost")
  const packagingCost = blank(form.packagingCost) ? null : whole(form.packagingCost, 0, MAX_RUPIAH)
  if (!blank(form.packagingCost) && packagingCost === null) return fail("The packaging cost must be whole rupiah, 0 or more.", "packagingCost")

  const category = blank(form.category) ? null : nameText(form.category)
  if (!blank(form.category) && category === null) return fail("Name the category, in 60 characters or fewer.", "category")
  // Said outright, or a form that does not know of the box would wipe it.
  if (typeof form.boxVaries !== "boolean") return fail("Say whether the box size changes every time.", "boxVaries")
  const hasBox = BOX_FIELDS.some(([key]) => !blank(form[key]))
  const empty = BOX_FIELDS.find(([key]) => blank(form[key]))
  if (hasBox && empty) return fail(`Enter the ${empty[1]} too, or leave all four box fields empty.`, empty[0])
  const pieces = hasBox ? whole(form.boxPieces, 1, MAX_COUNT) : null
  if (hasBox && pieces === null) return fail("Enter a whole number of pieces, 1 or more.", "boxPieces")
  const [length, width, height] = (["boxLength", "boxWidth", "boxHeight"] as const).map((key) => boxNumber(form[key]))
  if (hasBox && length === null) return fail(CM_ERROR, "boxLength")
  if (hasBox && width === null) return fail(CM_ERROR, "boxWidth")
  if (hasBox && height === null) return fail(CM_ERROR, "boxHeight")

  return {
    value: {
      sku: form.sku,
      is_planned: form.isPlanned,
      carton_size: carton,
      min_quantity: minimum,
      supplier_cost: supplierCost,
      packaging_cost: packagingCost,
      freight_category: category,
      box_pieces: pieces,
      box_length_cm: length,
      box_width_cm: width,
      box_height_cm: height,
      box_varies: form.boxVaries,
    },
  }
}

export function parseClosure(input: unknown): Parsed<{ id: string | null; row: Omit<RestockClosureRow, "id"> }> {
  const form = fields<ClosureInput>(input)
  if (form.id !== undefined && !isId(form.id)) return fail("That closure could not be found.")
  const name = typeof form.name === "string" ? form.name.trim() : ""
  if (!name) return fail("Give the closure a name.")
  const start = day(form.startDate)
  const end = day(form.endDate)
  if (start === null || end === null) return fail("Choose a real start and end date.")
  if (end < start) return fail("The end date cannot be before the start date.")
  const { kind } = form
  if (kind !== "supplier_closed" && kind !== "delivery_closed" && kind !== "demand") {
    return fail("Choose what kind of closure this is.")
  }
  const uplift = blank(form.upliftPercent) ? 0 : whole(form.upliftPercent, 0, 500)
  if (uplift === null) return fail("Extra sales must be from 0 to 500 percent.")
  if (typeof form.isConfirmed !== "boolean") return fail("Say whether the dates are confirmed.")

  return {
    value: {
      id: form.id ?? null,
      row: { name, start_date: start, end_date: end, kind, uplift_percent: uplift, is_confirmed: form.isConfirmed },
    },
  }
}

/** `storedPaidOn`: the saved payment's paid date, which may stay however old it has become. */
export function parsePayment(
  input: unknown,
  today: string,
  storedPaidOn: string | null = null,
): Parsed<{
  id: string | null
  shipment: BillShipment | null
  row: Pick<RestockPaymentRow, "amount" | "due_on" | "paid_on" | "note">
  forwarder?: string
  isBilled?: true
  isRestDue?: boolean
}> {
  const form = fields<PaymentInput>(input)
  if (form.id !== undefined && !isId(form.id)) return fail("That bill could not be found.")
  const amount = whole(form.amount, 1, MAX_RUPIAH)
  if (amount === null) return fail("Enter the amount in whole rupiah, above 0.")
  const dueOn = day(form.dueOn)
  if (dueOn === null) return fail("Choose a real due date.")
  const paidOn = blank(form.paidOn) ? null : day(form.paidOn)
  if (!blank(form.paidOn) && paidOn === null) return fail("Choose a real paid date, or leave it empty.")
  if (paidOn !== null && paidOn !== storedPaidOn && paidOn < oldestPaidDate(today)) return fail(PAID_YEAR_ERROR)
  if (!blank(form.note) && typeof form.note !== "string") return fail("The note must be text.")
  const note = typeof form.note === "string" ? form.note.trim() || null : null

  let shipment: BillShipment | null = null
  if (!blank(form.batchId) || !blank(form.kind)) {
    const { batchId, kind } = form
    if (form.id !== undefined) return fail("A saved bill cannot be moved to a shipment.")
    if (!isId(batchId) || (kind !== "supplier" && kind !== "packaging" && kind !== "freight")) {
      return fail("Choose both the shipment and the kind of bill.")
    }
    shipment = { batchId, kind }
  }

  const forwarder = blank(form.forwarder) ? undefined : nameText(form.forwarder)
  if (forwarder === null) return fail("Choose a forwarder.")
  // Of a saved bill the kind is only known to the database.
  if (forwarder !== undefined && form.id === undefined && shipment?.kind !== "freight") return fail("Only a freight bill has a forwarder.")

  if (form.isBilled !== undefined && typeof form.isBilled !== "boolean") return fail("Say whether this is the amount on the bill.")
  const isBilled = form.isBilled || undefined
  if (form.isRestDue !== undefined && typeof form.isRestDue !== "boolean") return fail(REST_UNANSWERED)
  const { isRestDue } = form

  return { value: { id: form.id ?? null, shipment, row: { amount, due_on: dueOn, paid_on: paidOn, note }, forwarder, isBilled, isRestDue } }
}

export function parseInBalance(input: { inBalance: unknown; paidOn: string | null }): Parsed<boolean> {
  if (typeof input.inBalance !== "boolean") return fail("Say whether the balance shows this bill.")
  if (input.inBalance && input.paidOn === null) return fail("Add the date you paid it first.")
  return { value: input.inBalance }
}

/**
 * The optional freight fields of a receipt. A wrong one is dropped: the stock has arrived either way. A wrong
 * amount takes the paid date with it, or the bill would be paid at the old estimate.
 */
export function parseFreightBill(amount: unknown, paidOn: unknown) {
  const value = blank(amount) ? null : whole(amount, 1, MAX_RUPIAH)
  const badAmount = !blank(amount) && value === null
  const date = blank(paidOn) || badAmount ? null : day(paidOn)
  const dropped = badAmount ? "amount" : !blank(paidOn) && date === null ? "date" : null
  return { amount: value, paidOn: date, dropped }
}
