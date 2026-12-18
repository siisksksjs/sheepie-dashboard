import type { Discount, ModelPrice } from "@/lib/shopee/insights/client"
import { formatCurrency } from "@/lib/utils"
import type { OfferModel } from "./offers"

/** The "Single" options of the earplug, the eye mask Apricot and Blue, and the pillow. */
export const SINGLE_OPTIONS: readonly number[] = [307549315765, 292953005422, 292953005431, 435804255043]

export type FlashSettings = { enabled: boolean; modelIds: number[]; offAmount: number; stock: number }
export const DEFAULT_FLASH: FlashSettings = { enabled: false, modelIds: [...SINGLE_OPTIONS], offAmount: 100, stock: 1 }

/** Booked this far ahead, so a price is never older than the hour that booked it. */
export const HORIZON_MS = 36 * 3_600_000
/** A slot this close to its start is neither booked nor rebooked. */
export const LEAD_MS = 10 * 60_000

export type Slot = { timeslotId: number; start: Date; end: Date }

export type FlashItem = {
  itemId: number
  modelId: number
  label: string
  /** What a buyer pays during the slot without the flash sale. */
  basePrice: number
  flashPrice: number
  stock: number
  result: "on" | "refused" | "left_out" | "switched_off"
  reason: string | null
  /** Flash stock left, read once after the session ends; 0 means the piece sold. */
  left: number | null
}

const overlaps = (from: Date, to: Date, slot: Slot) => from < slot.end && to > slot.start

/**
 * The lowest price during the slot without any flash sale: a discount of the
 * shop that touches the slot, else the original price. Shopee's current price
 * is the flash price while the shop's own flash sale runs, so it is never used.
 */
export function basePrice(model: Pick<ModelPrice, "itemId" | "modelId" | "originalPrice">, discounts: Discount[], slot: Slot): number {
  const promoted = discounts
    .filter((discount) => overlaps(discount.startAt, discount.endAt, slot))
    .flatMap((discount) => discount.prices)
    .filter((row) => row.itemId === model.itemId && row.modelId === model.modelId && row.price > 0)
    .map((row) => row.price)
  return Math.min(model.originalPrice, ...promoted)
}

/** Every chosen option for one slot: in at its flash price, or left out with the reason. */
export function planItems({
  models, prices, discounts, settings, minDiscountPercent, slot,
}: {
  models: OfferModel[]
  prices: ModelPrice[]
  discounts: Discount[]
  settings: FlashSettings
  minDiscountPercent: number
  slot: Slot
}): FlashItem[] {
  return settings.modelIds.map((modelId) => {
    const model = models.find((row) => row.modelId === modelId)
    const live = prices.find((row) => row.modelId === modelId)
    const item = (extra: Partial<FlashItem>): FlashItem => ({
      itemId: live?.itemId ?? model?.itemId ?? 0,
      modelId,
      label: model?.name ?? `Option ${modelId}`,
      basePrice: 0,
      flashPrice: 0,
      stock: settings.stock,
      result: "on",
      reason: null,
      left: null,
      ...extra,
    })
    const out = (reason: string, extra: Partial<FlashItem> = {}) => item({ result: "left_out", reason, ...extra })
    if (!model || !live) return out("Not on Shopee any more.")

    const base = basePrice(live, discounts, slot)
    const flashPrice = base - settings.offAmount
    const priced = { basePrice: base, flashPrice }
    if (model.isKit || model.packs !== 1) return out("Only single products go in.", priced)
    if (live.stock < settings.stock) return out("No stock on Shopee.", priced)
    const safe = model.safe.withAds ?? model.safe.asExtra
    if (model.cost === null || safe === null) return out("The product cost is missing, so it could lose money.", priced)
    if (flashPrice < safe) return out(`Below its lowest safe price of ${formatCurrency(safe)}.`, priced)
    if (flashPrice > live.originalPrice * (1 - minDiscountPercent / 100)) {
      return out(`No discount promotion runs, so ${formatCurrency(settings.offAmount)} off is less than Shopee's ${minDiscountPercent}%.`, priced)
    }
    return item(priced)
  })
}

/** Slots that start between 10 minutes and 36 hours from now that are not booked, or on their way to it. */
export function slotsToBook(slots: Slot[], known: { timeslotId: number; state: string }[], now: Date): Slot[] {
  const taken = new Set(known.filter((row) => row.state === "booking" || row.state === "booked").map((row) => row.timeslotId))
  const from = now.getTime() + LEAD_MS
  const to = now.getTime() + HORIZON_MS
  return slots.filter((slot) => !taken.has(slot.timeslotId) && slot.start.getTime() > from && slot.start.getTime() <= to)
}

/** Options that are on and may still go in, but at another flash price. */
export function stalePrices(items: FlashItem[], fresh: FlashItem[]): FlashItem[] {
  return items.filter((item) => {
    const now = fresh.find((row) => row.modelId === item.modelId)
    return item.result === "on" && now?.result === "on" && now.flashPrice !== item.flashPrice
  })
}

/** Options that are on but may no longer go in, with the reason. */
export function noLongerIn(items: FlashItem[], fresh: FlashItem[]): { item: FlashItem; reason: string }[] {
  return items.flatMap((item) => {
    if (item.result !== "on") return []
    const now = fresh.find((row) => row.modelId === item.modelId)
    if (now?.result === "on") return []
    return [{ item, reason: now?.reason ?? TAKEN_OUT }]
  })
}

export const TAKEN_OUT = "It was taken out of daily flash sales."
