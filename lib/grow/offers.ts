import { formatCurrency } from "@/lib/utils"
import { formatMoment } from "./format"
import { DEFAULT_SETTINGS, type GrowSettings } from "./settings"

const PRICE_STEP = 1_000
/** Fewer orders from ads than this make the cost of one order a guess. */
const MIN_AD_ORDERS = 10
const ENDING_SOON_MS = 3 * 86_400_000
const ENDED_NEWS_MS = 14 * 86_400_000
/** A replacement may start this long after the old discount ends. */
const HANDOVER_MS = 3_600_000
// A little short of 7 and 3 days: the email does not go out at the exact same second every morning.
const WEEK_HOURS = 7 * 24 - 6
const SOLD_OUT_QUIET_HOURS = 3 * 24 - 6

/** The lowest prices that do not lose money. Null when a cost is unknown. */
export type SafePrices = {
  /** For an order that came from an ad. */
  withAds: number | null
  /** For a product added to an order whose ad is already paid for. */
  asExtra: number | null
}

/** One option of a live listing: a colour, a pack or a kit. */
export type OfferModel = {
  itemId: number
  modelId: number
  sku: string
  name: string
  isKit: boolean
  /** The stocked products in it: itself, or what a kit is made of. */
  parts: { sku: string; name: string }[]
  packs: number
  price: number
  /** Product cost of the whole option; null when it is not filled in. */
  cost: number | null
  /** What Shopee still offers for sale. */
  stock: number
  safe: SafePrices
}

export type OfferDiscount = {
  id: number
  name: string
  startAt: string
  endAt: string
  prices: { itemId: number; modelId: number; price: number }[]
}

export type OfferWarning = {
  kind: "pack_price" | "below_safe" | "sold_out" | "discount_ending" | "discount_ended"
  key: string
  /** How long the email stays quiet about it; null means it is emailed once. */
  quietHours: number | null
  text: string
}

export function safePrices(cost: number | null, adCost: number | null, settings: GrowSettings = DEFAULT_SETTINGS): SafePrices {
  // An extra goes in a parcel that is already packed, so packaging only counts for a whole order.
  // A product cost of zero is a cost nobody filled in.
  if (!cost) return { withAds: null, asExtra: null }
  const lowest = (toCover: number) => Math.ceil(Number((toCover / (1 - settings.feeRate) / PRICE_STEP).toFixed(6))) * PRICE_STEP
  return { withAds: adCost === null ? null : lowest(cost + adCost + settings.packagingCost), asExtra: lowest(cost) }
}

export function adCostPerOrder(spend: number, orders: number): number | null {
  return orders >= MIN_AD_ORDERS ? spend / orders : null
}

export function modelLabel({ name, packs }: Pick<OfferModel, "name" | "packs">): string {
  return packs > 1 ? `${name}, pack of ${packs}` : name
}

function packWarnings(models: OfferModel[]): OfferWarning[] {
  return models
    .filter((single) => single.packs === 1 && !single.isKit)
    .flatMap((single): OfferWarning[] => {
      const dearer = models
        .filter((pack) => pack.itemId === single.itemId && pack.sku === single.sku && pack.packs > 1)
        .filter((pack) => pack.price > single.price * pack.packs)
        .sort((a, b) => a.packs - b.packs)
      if (dearer.length === 0) return []
      const lines = dearer.map(
        ({ packs, price }) =>
          `Pack of ${packs} is ${formatCurrency(price)}, ${packs} singles are ${formatCurrency(single.price * packs)}.`
      )
      return [
        {
          kind: "pack_price",
          key: `pack_price:${single.itemId}:${single.sku}`,
          quietHours: WEEK_HOURS,
          text: `${single.name}: packs cost more than buying singles. ${lines.join(" ")}`,
        },
      ]
    })
}

/** Whether every order at this price can lose money, or only one that came from an ad. */
export function priceRisk({ price, safe }: Pick<OfferModel, "price" | "safe">): "always" | "ads" | null {
  if (safe.asExtra !== null && price < safe.asExtra) return "always"
  return safe.withAds !== null && price < safe.withAds ? "ads" : null
}

function priceWarnings(models: OfferModel[]): OfferWarning[] {
  return models.flatMap((model): OfferWarning[] => {
    const risk = priceRisk(model)
    if (!risk) return []
    const limit =
      risk === "always"
        ? `Below ${formatCurrency(model.safe.asExtra!)}, every order can lose money.`
        : `Below ${formatCurrency(model.safe.withAds!)}, an order that came from an ad can lose money.`
    return [
      {
        kind: "below_safe",
        // With the price in it, a further drop is news straight away.
        key: `below_safe:${model.itemId}:${model.modelId}:${model.price}`,
        quietHours: WEEK_HOURS,
        text: `${modelLabel(model)} sells for ${formatCurrency(model.price)}. ${limit}`,
      },
    ]
  })
}

function soldOutWarnings(models: OfferModel[], stockBySku: ReadonlyMap<string, number>): OfferWarning[] {
  const products = new Map(models.flatMap((model) => model.parts).map((part) => [part.sku, part.name]))
  return [...products]
    .filter(([sku]) => (stockBySku.get(sku) ?? 1) <= 0)
    .map(([sku, name]) => {
      const selling = models.filter((model) => model.parts.some((part) => part.sku === sku))
      const kits = [...new Set(selling.filter((model) => model.isKit).map((model) => model.name))].join(", ")
      const where = kits && (selling.some((model) => !model.isKit) ? `, also in ${kits}` : ` in ${kits}`)
      return {
        kind: "sold_out",
        key: `sold_out:${sku}`,
        quietHours: SOLD_OUT_QUIET_HOURS,
        text: `${name}: the dashboard counts none left, but Shopee still sells it${where}. Set that stock to 0 in Shopee.`,
      }
    })
}

function discountWarnings(models: OfferModel[], discounts: OfferDiscount[], now: Date): OfferWarning[] {
  const byId = new Map(models.map((model) => [`${model.itemId}:${model.modelId}`, model]))
  return discounts.flatMap((discount): OfferWarning[] => {
    const covered = discount.prices.flatMap(({ itemId, modelId, price }) => {
      const model = byId.get(`${itemId}:${modelId}`)
      return model ? [{ model, price }] : []
    })
    if (covered.length === 0) return []
    const end = Date.parse(discount.endAt)
    const left = end - now.getTime()
    const base = { key: `${discount.id}:${discount.endAt}`, quietHours: null }
    if (left > 0) {
      if (left > ENDING_SOON_MS || Date.parse(discount.startAt) > now.getTime()) return []
      const takesOver = discounts.filter(
        (next) => next.id !== discount.id && Date.parse(next.startAt) <= end + HANDOVER_MS && Date.parse(next.endAt) > end
      )
      const isKept = ({ model }: { model: OfferModel }) =>
        takesOver.some((next) => next.prices.some((row) => row.itemId === model.itemId && row.modelId === model.modelId))
      if (covered.every(isKept)) return []
      return [
        {
          ...base,
          kind: "discount_ending",
          key: `discount_ending:${base.key}`,
          text: `The discount "${discount.name}" ends on ${formatMoment(discount.endAt)}. Extend it or make a new one to keep the prices.`,
        },
      ]
    }
    if (-left > ENDED_NEWS_MS) return []
    // A newer discount may already have taken over.
    const higher = covered.filter(({ model, price }) => model.price > price).map(({ model }) => model)
    if (higher.length === 0) return []
    const names = [...new Set(higher.map((model) => model.name))].join(", ")
    return [
      {
        ...base,
        kind: "discount_ended",
        key: `discount_ended:${base.key}`,
        text:
          `The discount "${discount.name}" ended on ${formatMoment(discount.endAt)}, and ` +
          `${higher.length} ${higher.length === 1 ? "price" : "prices"} went up: ${names}.`,
      },
    ]
  })
}

/** Everything about the current prices and discounts that needs a look, most costly first. */
export function checkOffers(input: {
  models: OfferModel[]
  discounts: OfferDiscount[]
  /** What the dashboard counts. A product that is not in it has unknown stock. */
  stockBySku: ReadonlyMap<string, number>
  now: Date
}): OfferWarning[] {
  // Nobody can buy an option without stock, so its price does no harm.
  const onSale = input.models.filter((model) => model.stock > 0)
  return [
    ...priceWarnings(onSale),
    ...soldOutWarnings(onSale, input.stockBySku),
    ...packWarnings(onSale),
    ...discountWarnings(onSale, input.discounts, input.now),
  ]
}
