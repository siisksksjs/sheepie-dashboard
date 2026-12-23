/**
 * The two parts of a shipment's time: until the forwarder's warehouse in China has it (the seller), and from there to
 * ours (the shipping). Only recorded and shown: the plan keeps its own days.
 */
import { daysInclusive } from "@/lib/grow/dates"
import type { InventoryPurchaseBatch, RestockTrackingRow, ShippingMode } from "@/lib/types/database.types"

import { day } from "./plan-forms"
import { dayText } from "./plan-text"
import { placeOf } from "./tracking"

export type ShipmentDates = Pick<
  InventoryPurchaseBatch, "order_date" | "arrival_date" | "restock_status" | "shipping_mode" | "forwarder_received_date" | "china_filled_on"
> & {
  /** Its receipt numbers with what the forwarder's tracking says. Left out when that is not there or could not be loaded. */
  receipts?: RestockTrackingRow[]
}
/** The days of the part it is `waiting` in are those so far. */
export type Legs = { sellerDays: number | null; shippingDays: number | null; waiting: "seller" | "shipping" | null }
/** `mode` is null for old shipments that were saved without one. */
export type AverageLegs = { mode: ShippingMode | null; sellerDays: number; shippingDays: number; count: number }

export const CHECK_DATES = "Check the dates"

/** False while the database does not have the column yet: then there is nothing to show or to save. */
export const hasForwarderDate = (shipment: ShipmentDates) => shipment.forwarder_received_date !== undefined

/**
 * A shipment with its receipts. A China warehouse date that the tracking filled in counts only while every receipt has
 * one: it never stands in for a receipt that was added later. One he typed always counts.
 */
export function withReceipts<T extends ShipmentDates & { id: string }>(shipment: T, tracking: RestockTrackingRow[] | null | undefined): T & Pick<ShipmentDates, "receipts"> {
  if (!tracking) return shipment
  const receipts = tracking.filter((receipt) => receipt.batch_id === shipment.id)
  const isFilled = Boolean(shipment.china_filled_on) && shipment.forwarder_received_date === shipment.china_filled_on
  const isEarly = isFilled && receipts.length > 0 && placeOf(receipts).chinaOn === null
  return { ...shipment, receipts, ...(isEarly && { forwarder_received_date: null }) }
}

const NO_LEGS: Legs = { sellerDays: null, shippingDays: null, waiting: null }

/** Null when the dates are in the wrong order. */
function daysBetween(start: string, end: string): number | null {
  const days = daysInclusive(start, end) - 1
  return days >= 0 ? days : null
}

/** Why this cannot be the day the China warehouse got the shipment, or null. */
export function receivedProblem(receivedOn: unknown, shipment: ShipmentDates, today: string): string | null {
  const date = day(receivedOn)
  if (date === null || date < shipment.order_date || date > today) return "Choose a date from the order date to today."
  return shipment.arrival_date !== null && date > shipment.arrival_date ? "It cannot be after the arrival date." : null
}

export function shippingLegs(shipment: ShipmentDates, today: string): Legs {
  const { order_date: orderedOn, arrival_date: arrivedOn, forwarder_received_date: receivedOn } = shipment
  const isArrived = shipment.restock_status === "arrived"
  if (!receivedOn) return isArrived ? NO_LEGS : { sellerDays: daysBetween(orderedOn, today), shippingDays: null, waiting: "seller" }

  const sellerDays = daysBetween(orderedOn, receivedOn)
  const end = isArrived ? arrivedOn : today
  const shippingDays = end === null ? null : daysBetween(receivedOn, end)
  if (sellerDays === null || (end !== null && shippingDays === null)) return NO_LEGS
  return { sellerDays, shippingDays, waiting: isArrived ? null : "shipping" }
}

const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"}`
const soFar = (days: number) => (days === 0 ? "since today" : `for ${daysText(days)}`)

/** Null when there is nothing to say: it arrived, and the day in China is not recorded. */
export function legsText(shipment: ShipmentDates, today: string): string | null {
  const { sellerDays, shippingDays, waiting } = shippingLegs(shipment, today)
  if (waiting === "seller") return sellerDays === null ? null : `With the seller ${soFar(sellerDays)}`
  if (sellerDays === null) return shipment.forwarder_received_date ? CHECK_DATES : null
  const seller = `Seller ${daysText(sellerDays)}`
  if (shippingDays === null) return seller
  return `${seller} · ${waiting ? `on the way ${soFar(shippingDays)}` : `Shipping ${daysText(shippingDays)}`}`
}

/** Where a shipment can be, in the order it goes. The middle ones are known only from the forwarder's tracking. */
const STAGES = [
  { id: "seller", label: "With the seller" },
  { id: "china", label: "At the China warehouse" },
  { id: "ship", label: "On the way to Indonesia" },
  { id: "jakarta", label: "In Jakarta" },
  { id: "delivered", label: "Delivered, count it and press Receive" },
  { id: "other", label: "Other shipments" },
] as const
export type Stage = (typeof STAGES)[number]

/** By the tracking, else by the day at the China warehouse. */
export function stageOf(shipment: ShipmentDates): Stage {
  const { step } = placeOf(shipment.receipts ?? [])
  const id: Stage["id"] = step ? step.stage : !hasForwarderDate(shipment) ? "other" : shipment.forwarder_received_date ? "china" : "seller"
  return STAGES.find((stage) => stage.id === id)!
}

/** The shipments by where they are, without the places that have none. */
export const stages = <T extends ShipmentDates>(shipments: T[]): (Stage & { shipments: T[] })[] =>
  STAGES
    .map((stage) => ({ ...stage, shipments: shipments.filter((shipment) => stageOf(shipment) === stage) }))
    .filter((stage) => stage.shipments.length > 0)

/** The same for one shipment on its way, and since when. */
export function whereText(shipment: ShipmentDates, today: string): string {
  const { forwarder_received_date: receivedOn, receipts = [] } = shipment
  const { step, since } = placeOf(receipts)
  if (step && since) return `${step.label}${step.stage === "delivered" ? "" : " since"} ${dayText(since, today)}`
  const { sellerDays } = shippingLegs(shipment, today)
  if (receivedOn) return sellerDays === null ? CHECK_DATES : `At China warehouse since ${dayText(receivedOn, today)}`
  return stageOf(shipment).id === "seller" && sellerDays !== null ? `With the seller ${soFar(sellerDays)}` : `Ordered ${dayText(shipment.order_date, today)}`
}

export type DeliveredGoods = { sku: string; orderDate: string; quantity: number }

/** What the forwarder has delivered and is not received yet. */
export const deliveredGoods = (shipments: (ShipmentDates & { items: { sku: string; quantity: number }[] })[]): DeliveredGoods[] =>
  shipments
    .filter((shipment) => shipment.restock_status === "in_transit" && stageOf(shipment).id === "delivered")
    .flatMap(({ order_date: orderDate, items }) => items.map(({ sku, quantity }) => ({ sku, orderDate, quantity })))

export function orderedText(orderDate: string, today: string): string {
  if (orderDate === today) return "Today"
  const on = dayText(orderDate, today)
  if (orderDate > today) return on
  const days = daysInclusive(orderDate, today) - 1
  return `${on}, ${days} ${days === 1 ? "day" : "days"} ago`
}

const average = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)

/** By mode, from the arrived shipments whose three dates are known and in order. */
export function averageLegs(shipments: ShipmentDates[]): AverageLegs[] {
  return (["sea", "air", null] as const).flatMap((mode) => {
    const complete = shipments.flatMap((shipment) => {
      if (shipment.shipping_mode !== mode || shipment.restock_status !== "arrived" || !shipment.arrival_date) return []
      const { sellerDays, shippingDays } = shippingLegs(shipment, shipment.arrival_date)
      return sellerDays === null || shippingDays === null ? [] : [{ sellerDays, shippingDays }]
    })
    if (complete.length === 0) return []
    return [{
      mode,
      sellerDays: average(complete.map((legs) => legs.sellerDays)),
      shippingDays: average(complete.map((legs) => legs.shippingDays)),
      count: complete.length,
    }]
  })
}

/** For Settings. Null while no shipment has the column of the China warehouse, so that nothing can be measured. */
export const measuredLegs = (shipments: ShipmentDates[]): AverageLegs[] | null =>
  shipments.length > 0 && !shipments.some(hasForwarderDate) ? null : averageLegs(shipments)

export function averageText({ mode, sellerDays, shippingDays, count }: AverageLegs): string {
  const name = mode === null ? "Sea or air not recorded" : mode === "sea" ? "Sea" : "Air"
  return `${name}: seller ${daysText(sellerDays)}, shipping ${daysText(shippingDays)}, from ${count} ${count === 1 ? "shipment" : "shipments"}`
}
