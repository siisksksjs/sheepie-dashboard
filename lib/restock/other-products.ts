/** The products the plan places no orders for: what is known of them, and why. Pure. */
import type { RestockPlanProductRow } from "@/lib/types/database.types"

import { freightBox, type FreightRate } from "./freight"
import type { PlanProduct } from "./plan"
import { toFreightProduct } from "./plan-bills"
import type { RestockPlanData } from "./plan-query"

/** Why no orders are suggested, and the part of Settings that helps. `action` is null when nothing there does. */
export type WhyNoOrders = { text: string; action: { label: string; opens: "products" | "freight" } | null }

export type OtherProduct = Pick<PlanProduct, "sku" | "name" | "stock" | "dailySales" | "incoming"> & {
  /** "new": never in stock or sold. "stocked": in stock before, never sold. */
  history: "new" | "stocked" | "sold"
  whyNot: WhyNoOrders
}

/** What a product starts with in Settings. Once its costs are typed, it is planned. */
export const newProductRow = (sku: string, today: string): RestockPlanProductRow => ({
  sku, is_planned: true, carton_size: 1, min_quantity: 1, supplier_cost: null, packaging_cost: null, freight_category: null,
  box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null, box_varies: false, ships_inside: false, costs_checked_on: today,
})

/**
 * How many go in a carton and the smallest order, as the form starts with them. Empty until someone has typed them:
 * 1 and 1 without any cost is only what the table needs, in a row that a bill's freight category made.
 */
export function orderSize(row: RestockPlanProductRow): { carton: string; smallest: string } {
  const isTyped = row.carton_size !== 1 || row.min_quantity !== 1 || row.supplier_cost !== null || row.packaging_cost !== null
  return isTyped ? { carton: String(row.carton_size), smallest: String(row.min_quantity) } : { carton: "", smallest: "" }
}

/** It has no box of its own, so it is never ordered alone. */
export const isOnlyInside = (row: Pick<RestockPlanProductRow, "ships_inside" | "box_pieces">) => row.ships_inside && row.box_pieces === null

const listed = new Intl.ListFormat("en-GB")

type Facts = {
  dailySales: number
  /** Null when no order shows what it sells for, or a cost is missing. */
  profitPerUnit: number | null
  forwarder: string
  rates: FreightRate[]
}

/** Null for a product that can be planned. `row` is null before anyone has entered it in Settings. */
export function whyNoOrders(row: RestockPlanProductRow | null, { dailySales, profitPerUnit, forwarder, rates }: Facts): WhyNoOrders | null {
  if (row && isOnlyInside(row)) {
    return { text: "No orders suggested: it travels inside other boxes, so order it with those.", action: null }
  }
  const missing = [
    ...(row?.supplier_cost == null ? ["supplier cost"] : []),
    ...(row?.packaging_cost == null ? ["packaging cost"] : []),
    ...(row?.freight_category == null ? ["freight category"] : []),
    ...(row?.box_pieces == null ? ["box size"] : []),
  ]
  if (row === null || missing.length > 0) {
    return { text: `No orders suggested: add its ${listed.format(missing)}.`, action: { label: "Add costs", opens: "products" } }
  }
  if (!row.is_planned) return { text: "Orders are switched off in Settings.", action: { label: "Open settings", opens: "products" } }
  if (freightBox(toFreightProduct(row, {}), forwarder, rates) === null) {
    return { text: `No orders suggested: ${forwarder} has no price for ${row.freight_category}.`, action: { label: "Open freight", opens: "freight" } }
  }
  if (dailySales <= 0) return { text: "No orders suggested until it sells.", action: null }
  if (profitPerUnit === null) return { text: "No orders suggested: no recent order shows its price.", action: null }
  if (profitPerUnit <= 0) return { text: "No orders suggested: it sells for less than it costs.", action: { label: "Check costs", opens: "products" } }
  return null
}

/**
 * The products that were meant to be in the plan and are not, where nothing else on the page says so. The timeline does,
 * but it needs a balance. One that is not in it is long gone, and only matters if it could be planned before.
 */
export function missingFromPlan({ skipped, others, productRows, input }: {
  skipped: RestockPlanData["skipped"]; others: Pick<OtherProduct, "sku">[]; productRows: RestockPlanProductRow[]; input: object | null
}): RestockPlanData["skipped"] {
  return skipped.filter(({ sku }) => {
    const row = productRows.find((other) => other.sku === sku)
    if (!row || isOnlyInside(row)) return false
    if (others.some((other) => other.sku === sku)) return input === null
    return row.supplier_cost !== null && row.packaging_cost !== null && row.freight_category !== null && row.box_pieces !== null
  })
}

/** The products Settings lists: those with a row, then those the timeline shows without one. `isNew`: not saved yet. */
export function settingsRows(
  { productRows, others, names }: { productRows: RestockPlanProductRow[]; others: Pick<OtherProduct, "sku">[]; names: Record<string, string> },
  today: string,
): { row: RestockPlanProductRow; isNew: boolean }[] {
  const nameOf = (sku: string) => names[sku] ?? sku
  const added = others
    .filter(({ sku }) => !productRows.some((row) => row.sku === sku))
    .sort((a, b) => nameOf(a.sku).localeCompare(nameOf(b.sku)))
  return [
    ...productRows.map((row) => ({ row, isNew: false })),
    ...added.map(({ sku }) => ({ row: newProductRow(sku, today), isNew: true })),
  ]
}
