import { formatCurrency } from "@/lib/utils"
import { adCostOf, basketText, onlyLoss, unknownProfit, type BasketResult, type Good, type WorstOrder } from "./baskets"
import { checkFree, isDraftId, isId, isTime, type ExtraOption, type ExtrasCatalog, type OpenOffer } from "./extras"
import { checkQuickDates, quickStart } from "./quick-dates"
import { countReach, type Reach, type RecentOrder, type Tier } from "./vouchers"

const NAME_MAX = 25
/** Shopee's limit. */
export const MAX_TIERS = 3
const MAX_PIECES = 100
/** Shopee wants less than 90% for the first step. */
export const MAX_PERCENT = 89
const MAX_SETS = 100
const MAX_DAYS = 180
const SUGGESTED_TIERS: Tier[] = [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }]
const SUGGESTED_PRODUCTS = 2

export type BundleDraft = {
  id: string
  name: string
  /** Their pieces count together. */
  itemIds: number[]
  tiers: Tier[]
  /** How many times one buyer gets a discount. Shopee gives it per set of pieces. */
  maxSets: number
  /** Null means right after the approval. In the form, "" is a date not picked yet. */
  startAt: string | null
  endAt: string
}
type Terms = Pick<BundleDraft, "itemIds" | "tiers">

/** What the form sent, or null when it is not a bundle at all. */
export function parseBundle(input: unknown): BundleDraft | null {
  const raw = (input ?? {}) as Partial<Record<keyof BundleDraft, unknown>>
  if (!isDraftId(raw.id) || typeof raw.name !== "string" || typeof raw.maxSets !== "number") return null
  if (!Array.isArray(raw.itemIds) || !raw.itemIds.every(isId) || !Array.isArray(raw.tiers)) return null
  const tiers = raw.tiers as Partial<Tier>[]
  if (!tiers.every((tier) => typeof tier?.pieces === "number" && typeof tier?.percent === "number")) return null
  if ((raw.startAt !== null && !isTime(raw.startAt)) || !isTime(raw.endAt)) return null
  return {
    id: raw.id,
    name: raw.name.trim(),
    itemIds: raw.itemIds,
    tiers: tiers.map(({ pieces, percent }) => ({ pieces: pieces!, percent: percent! })),
    maxSets: raw.maxSets,
    startAt: raw.startAt as string | null,
    endAt: raw.endAt,
  }
}

/** "Buy 2 for 5% off, buy 3 for 10% off" */
export const tiersText = (tiers: Tier[]): string =>
  tiers.map(({ pieces, percent }, index) => `${index === 0 ? "Buy" : "buy"} ${pieces} for ${percent}% off`).join(", ")

const worse = (a: BasketResult | null, b: BasketResult | null) => (a && (!b || a.left <= b.left) ? a : b)

/**
 * The order with the bundle that earns the least: for each step, its number of
 * pieces of the product that earns least. While that leaves money, every
 * further piece or set only adds to it. Null when a cost is unknown or
 * something is not filled in.
 */
export function bundleOrder({ itemIds, tiers }: Terms, catalog: ExtrasCatalog): WorstOrder | null {
  const goods = catalog.options.filter((option) => itemIds.includes(option.itemId))
  if (goods.length === 0 || tiers.length === 0 || tiers.some(({ pieces }) => !(pieces >= 1 && pieces <= MAX_PIECES))) return null
  if (goods.some((good) => good.cost === null || good.price <= 0)) return null

  let worst: BasketResult | null = null
  let withAd: BasketResult | null = null
  for (const { pieces, percent } of tiers) {
    const earnsOf = ({ price, cost }: Good) => price * (1 - percent / 100) * (1 - catalog.feeRate) - cost!
    const least = goods.reduce((a, b) => (earnsOf(b) < earnsOf(a) ? b : a))
    /** The order that begins with `first`. */
    const orderWith = (first: Good, adCost: number): BasketResult => ({
      basket: basketText([first, ...Array<Good>(pieces - 1).fill(least)]),
      left: Math.round(earnsOf(first) + (pieces - 1) * earnsOf(least) - adCost - catalog.packagingCost),
    })
    worst = worse(worst, orderWith(least, 0))
    for (const good of goods) {
      const adCost = adCostOf(good, catalog)
      if (adCost !== null) withAd = worse(withAd, orderWith(good, adCost))
    }
  }
  return worst && { ...worst, withAd }
}

/** The loss when an option that is sold out now comes back while the bundle runs, or null when there is none. */
export function bundleRestockLoss(terms: Terms, soldOut: ExtraOption[], catalog: ExtrasCatalog): BasketResult | null {
  const back = soldOut.filter((option) => option.cost !== null && terms.itemIds.includes(option.itemId))
  return back.length === 0 ? null : onlyLoss(bundleOrder(terms, { ...catalog, options: [...catalog.options, ...back] }))
}

export type CheaperPack = { label: string; packPrice: number; pieces: number; bundlePrice: number }

/** Packs that already cost no more than as many single ones with the bundle, so that step gives their buyers nothing new. */
export function cheaperPacks({ itemIds, tiers }: Terms, { options }: ExtrasCatalog): CheaperPack[] {
  return tiers.flatMap(({ pieces, percent }) =>
    options
      .filter((pack) => pack.packs === pieces && itemIds.includes(pack.itemId))
      .flatMap((pack) => {
        const single = options.find((option) => option.itemId === pack.itemId && option.packs === 1 && pack.label.startsWith(`${option.label}, `))
        const bundlePrice = single && Math.round((single.price * pieces * (100 - percent)) / 100)
        return bundlePrice && pack.price <= bundlePrice ? [{ label: pack.label, packPrice: pack.price, pieces, bundlePrice }] : []
      })
  )
}

function checkTiers(tiers: Tier[]): string | null {
  if (tiers.length < 1 || tiers.length > MAX_TIERS) return `A bundle needs 1 to ${MAX_TIERS} steps.`
  if (!tiers.every(({ pieces }) => Number.isInteger(pieces) && pieces >= 2 && pieces <= MAX_PIECES)) return `A step needs 2 to ${MAX_PIECES} pieces.`
  if (!tiers.every(({ percent }) => Number.isInteger(percent) && percent >= 1 && percent <= MAX_PERCENT)) {
    return `The discount must be 1 to ${MAX_PERCENT}%, without decimals.`
  }
  const steps = tiers.slice(1).map((tier, index) => [tiers[index], tier])
  if (steps.some(([before, tier]) => tier.pieces <= before.pieces)) return "Each step needs more pieces than the one before."
  if (steps.some(([before, tier]) => tier.percent < before.percent)) return "Each step needs at least the discount of the one before."
  return null
}

function checkTerms(draft: BundleDraft, catalog: ExtrasCatalog): string | null {
  const wrongTiers = checkTiers(draft.tiers)
  if (wrongTiers) return wrongTiers
  const unknown = unknownProfit(draft.itemIds, catalog)
  if (unknown) return unknown
  const unpriced = catalog.options.find((option) => draft.itemIds.includes(option.itemId) && !(option.price > 0))
  if (unpriced) return `${unpriced.label} has no price on Shopee yet, so the profit is unknown.`
  const order = bundleOrder(draft, catalog)
  if (!order || order.left >= 0) return null
  return `An order of ${order.basket} loses money with this bundle: about ${formatCurrency(-order.left)}. Lower the discount or pick other products.`
}

/** Everything that stops a bundle from being sent. The form and the server both use it. */
export function checkBundle(draft: BundleDraft, catalog: ExtrasCatalog, open: OpenOffer[], now: Date): string[] {
  const errors: string[] = []
  if (!draft.name.trim()) errors.push("Give the bundle a name.")
  else if (draft.name.length > NAME_MAX) errors.push(`Shopee allows ${NAME_MAX} letters in a name. This one has ${draft.name.length}.`)

  if (draft.itemIds.length === 0) errors.push("Pick the products.")
  else if (!draft.itemIds.every((itemId) => catalog.listings.some((row) => row.itemId === itemId))) errors.push("One of the products is not on sale in Shopee.")
  else {
    const wrong = checkTerms(draft, catalog)
    if (wrong) errors.push(wrong)
  }

  if (!(Number.isInteger(draft.maxSets) && draft.maxSets >= 1 && draft.maxSets <= MAX_SETS)) {
    errors.push(`The number of sets per buyer must be 1 to ${MAX_SETS}.`)
  }

  const wrongDates = checkQuickDates(draft, now, { maxDays: MAX_DAYS, tooLong: "A bundle can run for at most 6 months." })
  if (wrongDates) return [...errors, wrongDates]
  const when = { start: quickStart(draft.startAt, now), end: new Date(draft.endAt) }
  return [...errors, ...checkFree(new Set(draft.itemIds), when, open, catalog)]
}

/** Orders with these products, and those among them with at least this many pieces. */
export const countPieces = (orders: RecentOrder[], skus: ReadonlySet<string>, pieces: number): Reach => countReach(orders, skus, pieces, "quantity")

/** A first bundle for the two cheapest products. `busy` listings are in another offer, so they are left out. */
export function suggestBundle(catalog: ExtrasCatalog, busy: ReadonlySet<number>): Terms | null {
  const itemIds = catalog.listings
    .filter((listing) => listing.price !== null && !listing.hasUnlinked)
    .sort((a, b) => a.price! - b.price!)
    .slice(0, SUGGESTED_PRODUCTS)
    .map((listing) => listing.itemId)
    .filter((itemId) => !busy.has(itemId))
  const terms: Terms = { itemIds, tiers: SUGGESTED_TIERS }
  const order = bundleOrder(terms, catalog)
  return order && order.left >= 0 ? terms : null
}
