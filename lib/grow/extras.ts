import { formatCurrency } from "@/lib/utils"
import { formatMoment } from "./format"

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Shopee wants at least an hour; the rest is for the minutes it takes to send. */
const SOONEST_START_MS = 65 * 60_000
/** Shopee's limit is 6 months. */
const MAX_DAYS = 180
const NAME_MAX = 25
const MAX_EXTRAS = 100
/** A request cannot take this long, so an offer still "sending" was cut off. */
const CUT_OFF_MS = 5 * 60_000
const SUGGESTED_SHARE = 0.82
const PRICE_STEP = 1_000
/** With fewer than this left, an offer sells out before it teaches anything. */
const MIN_SUGGESTED_STOCK = 20

export type ExtraOption = {
  itemId: number
  modelId: number
  label: string
  /** The name of the listing it is sold in. */
  listing: string
  isKit: boolean
  packs: number
  price: number
  /** Product cost of the option; null when it is not filled in. */
  cost: number | null
  /** The lowest price that does not lose money; null without a cost. */
  lowest: number | null
  /** What the dashboard counts; null for a kit or an uncounted product. */
  counted: number | null
}
export type ExtrasCatalog = {
  /** `price` is the cheapest single product; null when a listing only sells kits. */
  listings: { itemId: number; label: string; price: number | null }[]
  options: ExtraOption[]
}

export type Draft = {
  id: string
  name: string
  mainItemIds: number[]
  extras: { itemId: number; modelId: number; price: number }[]
  /** How many extras one order may have. */
  perOrder: number
  /** Null means as soon as Shopee allows. */
  startAt: string | null
  endAt: string
}
/** Another add-on or gift deal, from the dashboard or from Seller Centre. */
export type OpenOffer = { name: string; itemIds: number[]; startAt: string; endAt: string }

export type OfferState = "sending" | "live" | "stopped" | "failed" | "unclear"
export type OfferStatus = "sending" | "scheduled" | "running" | "ended" | "stopped" | "failed" | "unclear"

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isTime = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value))

/** What the form sent, or null when it is not an offer at all. */
export function parseDraft(input: unknown): Draft | null {
  const raw = (input ?? {}) as Partial<Record<keyof Draft, unknown>>
  if (typeof raw.id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(raw.id)) return null
  if (typeof raw.name !== "string" || !Number.isInteger(raw.perOrder)) return null
  if (!Array.isArray(raw.mainItemIds) || !raw.mainItemIds.every(isId)) return null
  if (!Array.isArray(raw.extras)) return null
  const extras = raw.extras as Partial<Draft["extras"][number]>[]
  if (!extras.every((extra) => isId(extra?.itemId) && isId(extra?.modelId) && typeof extra?.price === "number")) return null
  if ((raw.startAt !== null && !isTime(raw.startAt)) || !isTime(raw.endAt)) return null
  return {
    id: raw.id,
    name: raw.name.trim(),
    mainItemIds: raw.mainItemIds,
    extras: extras.map(({ itemId, modelId, price }) => ({ itemId: itemId!, modelId: modelId!, price: price! })),
    perOrder: raw.perOrder as number,
    startAt: raw.startAt as string | null,
    endAt: raw.endAt,
  }
}

export function resolveStart(startAt: string | null, now: Date): Date {
  return startAt === null ? new Date(now.getTime() + SOONEST_START_MS) : new Date(startAt)
}

function checkExtra(extra: Draft["extras"][number], catalog: ExtrasCatalog): string | null {
  const option = catalog.options.find((row) => row.itemId === extra.itemId && row.modelId === extra.modelId)
  if (!option) return "One of the extras is not on sale in Shopee."
  if (option.lowest === null) return `${option.label} has no product cost, so its profit is unknown. Add it in Products first.`
  if (!(extra.price > 0)) return `Enter a price for ${option.label}.`
  if (!Number.isInteger(extra.price)) return `The price of ${option.label} must be in whole rupiah.`
  if (extra.price < option.lowest) return `${option.label} can lose money below ${formatCurrency(option.lowest)}.`
  if (extra.price >= option.price) return `${option.label} already sells for ${formatCurrency(option.price)}. The extra must cost less.`
  return null
}

/** Everything that stops an offer from being sent. The form and the server both use it. */
export function checkDraft(draft: Draft, catalog: ExtrasCatalog, open: OpenOffer[], now: Date): string[] {
  const errors: string[] = []
  const listingName = (itemId: number) => catalog.listings.find((row) => row.itemId === itemId)?.label ?? "This product"

  if (!draft.name.trim()) errors.push("Give the offer a name.")
  else if (draft.name.length > NAME_MAX) errors.push(`Shopee allows ${NAME_MAX} letters in a name. This one has ${draft.name.length}.`)

  if (draft.mainItemIds.length === 0) errors.push("Pick a main product.")
  else if (draft.mainItemIds.some((id) => !catalog.listings.some((row) => row.itemId === id))) {
    errors.push("A main product is not on sale in Shopee.")
  }

  if (draft.extras.length === 0) errors.push("Pick at least one extra.")
  else if (draft.extras.length > MAX_EXTRAS) errors.push(`Shopee allows ${MAX_EXTRAS} extras.`)
  const keys = draft.extras.map((extra) => `${extra.itemId}:${extra.modelId}`)
  if (new Set(keys).size < keys.length) errors.push("An extra is in the list twice.")
  for (const extra of draft.extras) {
    const error = checkExtra(extra, catalog)
    if (error) errors.push(error)
  }
  const both = draft.mainItemIds.find((id) => draft.extras.some((extra) => extra.itemId === id))
  if (both !== undefined) errors.push(`${listingName(both)} cannot be a main product and an extra in the same offer.`)

  if (!(draft.perOrder >= 1 && draft.perOrder <= 100)) errors.push("Extras per order must be 1 to 100.")

  const start = resolveStart(draft.startAt, now).getTime()
  const end = Date.parse(draft.endAt)
  if (start < now.getTime() + HOUR) errors.push("Shopee needs the start to be at least 1 hour from now.")
  else if (end < start + HOUR) errors.push("The end must be at least 1 hour after the start.")
  else if (end > start + MAX_DAYS * DAY) errors.push("Shopee allows at most 6 months.")

  const items = new Set([...draft.mainItemIds, ...draft.extras.map((extra) => extra.itemId)])
  for (const other of open) {
    if (Date.parse(other.startAt) >= end || Date.parse(other.endAt) <= start) continue
    const shared = other.itemIds.find((id) => items.has(id))
    if (shared === undefined) continue
    errors.push(
      `${listingName(shared)} is already in "${other.name}" until ${formatMoment(other.endAt)}. ` +
        "Shopee allows a product in one add-on or gift deal at a time."
    )
  }
  return errors
}

/** What an extra leaves after Shopee's fee and its own cost. The order's ad is already paid for. */
export function extraProfit(price: number, cost: number, feeRate: number): number {
  return Math.round(price * (1 - feeRate) - cost)
}

export function offerStatus(
  offer: { state: OfferState; startAt: string; endAt: string; createdAt: string },
  now: Date
): OfferStatus {
  const at = now.getTime()
  if (offer.state === "sending") return at - Date.parse(offer.createdAt) > CUT_OFF_MS ? "unclear" : "sending"
  if (offer.state !== "live") return offer.state
  if (Date.parse(offer.endAt) <= at) return "ended"
  return Date.parse(offer.startAt) > at ? "scheduled" : "running"
}

/** A first offer to start from: the dearest product, with the single product there is most of. */
export function suggestOffer(catalog: ExtrasCatalog): Pick<Draft, "mainItemIds" | "extras"> | null {
  const main = catalog.listings
    .filter((listing) => listing.price !== null)
    .sort((a, b) => b.price! - a.price!)[0]
  if (!main) return null
  const extra = catalog.options
    .filter((option) => !option.isKit && option.packs === 1 && option.itemId !== main.itemId && option.lowest !== null)
    .filter((option) => (option.counted ?? 0) >= MIN_SUGGESTED_STOCK)
    .map((option) => ({
      option,
      price: Math.max(option.lowest!, Math.round((option.price * SUGGESTED_SHARE) / PRICE_STEP) * PRICE_STEP),
    }))
    .filter(({ option, price }) => price < option.price)
    .sort((a, b) => b.option.counted! - a.option.counted!)[0]
  if (!extra) return null
  return { mainItemIds: [main.itemId], extras: [{ itemId: extra.option.itemId, modelId: extra.option.modelId, price: extra.price }] }
}

export type SoldLine = { orderId: string; itemId: number; modelId: number; isExtra: boolean; quantity: number; price: number }
export type ExtrasResult = {
  /** Orders with the main product while the offer ran. */
  mainOrders: number
  /** Those that took an extra. */
  takenOrders: number
  units: number
  profit: number
}

/** `orders` says whether an order counts as a sale, and Shopee's share of it when known. */
export function summarizeExtras(
  extras: { itemId: number; modelId: number; cost: number }[],
  lines: SoldLine[],
  orders: ReadonlyMap<string, { counts: boolean; feeShare: number | null }>,
  feeRate: number
): ExtrasResult {
  const all = new Set<string>()
  const taken = new Set<string>()
  let units = 0
  let profit = 0
  for (const line of lines) {
    const order = orders.get(line.orderId)
    if (!order?.counts) continue
    all.add(line.orderId)
    if (!line.isExtra) continue
    taken.add(line.orderId)
    units += line.quantity
    const cost = extras.find((extra) => extra.itemId === line.itemId && extra.modelId === line.modelId)?.cost ?? 0
    profit += line.quantity * (line.price * (1 - (order.feeShare ?? feeRate)) - cost)
  }
  return { mainOrders: all.size, takenOrders: taken.size, units, profit: Math.round(profit) }
}
