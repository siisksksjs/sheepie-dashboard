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
const SPEND_STEP = 100_000
/** Far above any order so far, so more is a typing mistake. */
const MAX_SPEND = 20_000_000
/** Prices are compared in steps of at least this much rupiah, to keep the sums short. */
const MIN_MONEY_STEP = 100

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
  /** The lowest price for an order that came from an ad; null when that is unknown. */
  withAds: number | null
  /** What the dashboard counts; null for a kit or an uncounted product. */
  counted: number | null
}
export type ExtrasCatalog = {
  /** What Shopee may keep from an order, as a share of its price. */
  feeRate: number
  /** Rupiah for each order. */
  packagingCost: number
  /**
   * `price` is the cheapest single product; null when a listing only sells kits.
   * `hasUnlinked` means it also sells options that no product is linked to.
   */
  listings: { itemId: number; label: string; price: number | null; hasUnlinked: boolean }[]
  options: ExtraOption[]
}

export type Draft = {
  id: string
  name: string
  mainItemIds: number[]
  /** The extras, or the gifts to choose from. A gift has a price of 0. */
  extras: { itemId: number; modelId: number; price: number }[]
  /** How many extras one order may have. */
  perOrder: number
  /** What a buyer must spend on the main products to get a gift. Null makes it a checkout extra. */
  minSpend: number | null
  /** Null means as soon as Shopee allows. In the form, "" is a date not picked yet. */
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
  if (raw.minSpend !== null && typeof raw.minSpend !== "number") return null
  if ((raw.startAt !== null && !isTime(raw.startAt)) || !isTime(raw.endAt)) return null
  return {
    id: raw.id,
    name: raw.name.trim(),
    mainItemIds: raw.mainItemIds,
    extras: extras.map(({ itemId, modelId, price }) => ({ itemId: itemId!, modelId: modelId!, price: price! })),
    perOrder: raw.perOrder as number,
    minSpend: raw.minSpend,
    startAt: raw.startAt as string | null,
    endAt: raw.endAt,
  }
}

export function resolveStart(startAt: string | null, now: Date): Date {
  return startAt === null ? new Date(now.getTime() + SOONEST_START_MS) : new Date(startAt)
}

const findOption = (extra: { itemId: number; modelId: number }, catalog: ExtrasCatalog) =>
  catalog.options.find((row) => row.itemId === extra.itemId && row.modelId === extra.modelId)

function checkExtra(extra: Draft["extras"][number], isGift: boolean, catalog: ExtrasCatalog): string | null {
  const option = findOption(extra, catalog)
  if (!option) return `One of the ${isGift ? "gifts" : "extras"} is not on sale in Shopee.`
  if (option.lowest === null) return `${option.label} has no product cost, so its profit is unknown. Add it in Products first.`
  if (isGift) return extra.price === 0 ? null : `${option.label} must be free.`
  if (!(extra.price > 0)) return `Enter a price for ${option.label}.`
  if (!Number.isInteger(extra.price)) return `The price of ${option.label} must be in whole rupiah.`
  if (extra.price < option.lowest) return `${option.label} can lose money below ${formatCurrency(option.lowest)}.`
  if (extra.price >= option.price) return `${option.label} already sells for ${formatCurrency(option.price)}. The extra must cost less.`
  return null
}

/** An order with the gift, and what is left of it after the fee, all costs and the gift. */
type GiftOrder = { basket: string; left: number }
export type SmallestOrder = GiftOrder & {
  /** The worst order that an ad brought; null when no ad cost is known. */
  withAd: GiftOrder | null
}

function commonStep(prices: number[]): number {
  const divide = (a: number, b: number): number => (b === 0 ? a : divide(b, a % b))
  return Math.max(MIN_MONEY_STEP, prices.reduce(divide))
}

/** The order that gets the gift and earns the least, also as a mix of products. Null when a cost is unknown. */
export function smallestOrder(
  { mainItemIds, extras, minSpend }: Pick<Draft, "mainItemIds" | "extras" | "minSpend">,
  { options, feeRate, packagingCost }: ExtrasCatalog
): SmallestOrder | null {
  const giftCosts = extras.map((extra) => options.find((row) => row.itemId === extra.itemId && row.modelId === extra.modelId)?.cost ?? null)
  const mains = options.filter((option) => mainItemIds.includes(option.itemId))
  if (!minSpend || !(minSpend > 0 && minSpend <= MAX_SPEND) || mains.length === 0 || giftCosts.length === 0) return null
  if (giftCosts.includes(null) || mains.some((option) => option.cost === null || option.price <= 0)) return null

  const keep = 1 - feeRate
  const step = commonStep(mains.map((option) => option.price))
  const goods = mains.map(({ label, price, cost, withAds }) => ({
    label,
    steps: Math.ceil(price / step),
    earns: price * keep - cost!,
    adCost: withAds === null ? null : Math.max(0, withAds * keep - cost! - packagingCost),
  }))
  // least[n] is the least that products worth n steps or more can earn, and last[n] the product that gets there.
  const goal = Math.ceil(minSpend / step)
  const least = new Float64Array(goal + 1)
  const last = new Int32Array(goal + 1)
  const before = (n: number, good: number) => Math.max(0, n - goods[good].steps)
  for (let n = 1; n <= goal; n++) {
    least[n] = Infinity
    for (let i = 0; i < goods.length; i++) {
      const earns = goods[i].earns + least[before(n, i)]
      if (earns < least[n]) {
        least[n] = earns
        last[n] = i
      }
    }
  }

  const extraCost = Math.max(...giftCosts.map(Number)) + packagingCost
  const order = (first: number, earns: number): GiftOrder => {
    const units = new Map([[first, 1]])
    for (let n = before(goal, first); n > 0; n = before(n, last[n])) units.set(last[n], (units.get(last[n]) ?? 0) + 1)
    const basket = [...units]
      .sort(([a], [b]) => goods[b].steps - goods[a].steps)
      .map(([good, count]) => `${count} x ${goods[good].label}`)
      .join(" and ")
    return { basket, left: Math.round(earns - extraCost) }
  }
  const advertised = goods
    .flatMap(({ earns, adCost }, i) => (adCost === null ? [] : [{ i, earns: earns - adCost + least[before(goal, i)] }]))
    .sort((a, b) => a.earns - b.earns)[0]
  return { ...order(last[goal], least[goal]), withAd: advertised ? order(advertised.i, advertised.earns) : null }
}

function checkGift(draft: Pick<Draft, "mainItemIds" | "extras" | "minSpend">, catalog: ExtrasCatalog): string[] {
  const minSpend = draft.minSpend!
  if (!Number.isSafeInteger(minSpend) || minSpend < 1) return ["Enter the lowest spend, in whole rupiah."]
  if (minSpend > MAX_SPEND) return [`The lowest spend cannot be more than ${formatCurrency(MAX_SPEND)}.`]
  const unlinked = catalog.listings.find((row) => row.hasUnlinked && draft.mainItemIds.includes(row.itemId))
  if (unlinked) return [`${unlinked.label} has options that are not linked to a product, so the profit is unknown. Link them in Settings first.`]
  const unknown = catalog.options.find((row) => row.cost === null && draft.mainItemIds.includes(row.itemId))
  if (unknown) return [`${unknown.label} has no product cost, so the profit of this deal is unknown. Add it in Products first.`]
  const order = smallestOrder(draft, catalog)
  if (!order || order.left >= 0) return []
  return [
    `An order of ${order.basket} loses money with this gift: about ${formatCurrency(-order.left)}. ` +
      "Raise the lowest spend or pick a cheaper gift.",
  ]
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

  const isGift = draft.minSpend !== null
  const thing = isGift ? "gift" : "extra"
  if (draft.extras.length === 0) errors.push(`Pick at least one ${thing}.`)
  else if (draft.extras.length > MAX_EXTRAS) errors.push(`Shopee allows ${MAX_EXTRAS} ${thing}s.`)
  const keys = draft.extras.map((extra) => `${extra.itemId}:${extra.modelId}`)
  if (new Set(keys).size < keys.length) errors.push(`${isGift ? "A gift" : "An extra"} is in the list twice.`)
  for (const extra of draft.extras) {
    const error = checkExtra(extra, isGift, catalog)
    if (error) errors.push(error)
  }
  const both = draft.mainItemIds.find((id) => draft.extras.some((extra) => extra.itemId === id))
  if (both !== undefined) errors.push(`${listingName(both)} cannot be a main product and ${isGift ? "a gift" : "an extra"} in the same offer.`)

  if (isGift) {
    errors.push(...checkGift(draft, catalog))
    if (draft.perOrder !== 1) errors.push("A buyer gets one gift per order.")
  } else if (!(draft.perOrder >= 1 && draft.perOrder <= 100)) errors.push("Extras per order must be 1 to 100.")

  if (draft.startAt === "" || draft.endAt === "") return [...errors, "Pick the dates."]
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

const dearestListing = (catalog: ExtrasCatalog) =>
  catalog.listings.filter((listing) => listing.price !== null).sort((a, b) => b.price! - a.price!)[0]

/** Single products with a known cost and enough stock to put in an offer. */
const goodExtras = (catalog: ExtrasCatalog, mainItemId: number) =>
  catalog.options
    .filter((option) => !option.isKit && option.packs === 1 && option.itemId !== mainItemId && option.lowest !== null)
    .filter((option) => (option.counted ?? 0) >= MIN_SUGGESTED_STOCK)

/** A first gift deal: the dearest product, with the gift that costs least. `busy` listings are in another offer. */
export function suggestGift(catalog: ExtrasCatalog, busy: ReadonlySet<number>): Pick<Draft, "mainItemIds" | "extras" | "minSpend"> | null {
  const main = dearestListing(catalog)
  if (!main || busy.has(main.itemId)) return null
  const gift = goodExtras(catalog, main.itemId)
    .filter((option) => option.cost !== null && !busy.has(option.itemId))
    .sort((a, b) => a.cost! - b.cost!)[0]
  if (!gift) return null
  const suggestion = {
    mainItemIds: [main.itemId],
    extras: [{ itemId: gift.itemId, modelId: gift.modelId, price: 0 }],
    minSpend: Math.floor(main.price! / SPEND_STEP) * SPEND_STEP || main.price!,
  }
  return checkGift(suggestion, catalog).length === 0 ? suggestion : null
}

/** A first offer to start from: the dearest product, with the single product there is most of. */
export function suggestOffer(catalog: ExtrasCatalog): Pick<Draft, "mainItemIds" | "extras"> | null {
  const main = dearestListing(catalog)
  if (!main) return null
  const extra = goodExtras(catalog, main.itemId)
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
  /** Orders with the main product while the offer ran. For a gift, only those that spent enough. */
  mainOrders: number
  /** Those that took an extra. */
  takenOrders: number
  units: number
  profit: number
}

/** `orders` says whether an order counts as a sale, and Shopee's share of it when known. `minSpend` is 0 for extras. */
export function summarizeExtras(
  extras: { itemId: number; modelId: number; cost: number }[],
  lines: SoldLine[],
  orders: ReadonlyMap<string, { counts: boolean; feeShare: number | null }>,
  feeRate: number,
  minSpend = 0
): ExtrasResult {
  const spent = new Map<string, number>()
  const taken = new Set<string>()
  let units = 0
  let profit = 0
  for (const line of lines) {
    const order = orders.get(line.orderId)
    if (!order?.counts) continue
    spent.set(line.orderId, (spent.get(line.orderId) ?? 0) + (line.isExtra ? 0 : line.price * line.quantity))
    if (!line.isExtra) continue
    taken.add(line.orderId)
    units += line.quantity
    const cost = extras.find((extra) => extra.itemId === line.itemId && extra.modelId === line.modelId)?.cost ?? 0
    profit += line.quantity * (line.price * (1 - (order.feeShare ?? feeRate)) - cost)
  }
  const mainOrders = [...spent].filter(([id, amount]) => amount >= minSpend || taken.has(id)).length
  return { mainOrders, takenOrders: taken.size, units, profit: Math.round(profit) }
}
