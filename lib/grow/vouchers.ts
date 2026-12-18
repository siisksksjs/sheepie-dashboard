import { formatCurrency } from "@/lib/utils"
import { MAX_SPEND, onlyLoss, unknownProfit, worstOrder, type BasketResult, type Good, type Needed, type WorstOrder } from "./baskets"
import { isDraftId, isId, isTime, type ExtraOption, type ExtrasCatalog } from "./extras"
import { checkQuickDates } from "./quick-dates"

/** Shopee's limit is 3 months; the shortest three have 89 days. */
const MAX_DAYS = 89
const NAME_MAX = 40
const MAX_PERCENT = 90
const MAX_USES = 10_000
const SPEND_STEP = 50_000
const SUGGESTED_SHARE = 0.05
const AMOUNT_STEP = 5_000

export const SHOWN = ["everyone", "live", "code"] as const
/** Who can find the voucher: everyone, only buyers in a live, or only those who have the code. */
export type Shown = (typeof SHOWN)[number]

export type VoucherDraft = {
  id: string
  name: string
  code: string
  wholeShop: boolean
  /** Empty for the whole shop. */
  itemIds: number[]
  shown: Shown
  /** Null for a fixed amount. */
  percent: number | null
  /** Rupiah off, or the most that a percentage may take off. */
  amount: number
  minSpend: number
  /** How many times it can be used in all. */
  quantity: number
  /** Null means right after the approval. In the form, "" is a date not picked yet. */
  startAt: string | null
  endAt: string
}
type Discount = Pick<VoucherDraft, "percent" | "amount">
type Terms = Discount & Pick<VoucherDraft, "wholeShop" | "itemIds" | "minSpend">
/** A gift deal that can meet a voucher in one order. */
export type OpenGift = { name: string; itemIds: number[]; minSpend: number; giftCost: number; startAt: string; endAt: string }
/** Checkout extras that a buyer can add to an order with a voucher. */
export type OpenExtra = {
  name: string
  mainItemIds: number[]
  extras: { itemId: number; label: string; price: number; cost: number }[]
  startAt: string
  endAt: string
}
/** One step of a bundle deal: this many pieces for this much off. */
export type Tier = { pieces: number; percent: number }
/** A bundle deal whose products can be bought with a voucher. */
export type OpenBundle = { name: string; itemIds: number[]; tiers: Tier[]; startAt: string; endAt: string }
type Running = Terms & { start: Date; end: Date }
export type OpenVoucher = Terms & { name: string; startAt: string; endAt: string }

/** What the form sent, or null when it is not a voucher at all. */
export function parseVoucher(input: unknown): VoucherDraft | null {
  const raw = (input ?? {}) as Partial<Record<keyof VoucherDraft, unknown>>
  if (!isDraftId(raw.id) || typeof raw.name !== "string" || typeof raw.code !== "string") return null
  if (typeof raw.wholeShop !== "boolean" || !Array.isArray(raw.itemIds) || !raw.itemIds.every(isId)) return null
  if (!SHOWN.includes(raw.shown as Shown)) return null
  if (raw.percent !== null && typeof raw.percent !== "number") return null
  if (typeof raw.amount !== "number" || typeof raw.minSpend !== "number" || typeof raw.quantity !== "number") return null
  if ((raw.startAt !== null && !isTime(raw.startAt)) || !isTime(raw.endAt)) return null
  return {
    id: raw.id,
    name: raw.name.trim(),
    code: raw.code.trim().toUpperCase(),
    wholeShop: raw.wholeShop,
    itemIds: raw.wholeShop ? [] : raw.itemIds,
    shown: raw.shown as Shown,
    percent: raw.percent,
    amount: raw.amount,
    minSpend: raw.minSpend,
    quantity: raw.quantity,
    startAt: raw.startAt as string | null,
    endAt: raw.endAt,
  }
}

export function discountAt({ percent, amount }: Discount, spend: number): number {
  return percent === null ? amount : Math.min((spend * percent) / 100, amount)
}

/** "Rp 15.000 off" or "5% off, at most Rp 20.000". */
export function discountText({ percent, amount }: Discount): string {
  return percent === null ? `${formatCurrency(amount)} off` : `${percent}% off, at most ${formatCurrency(amount)}`
}

const goodsOf = ({ wholeShop, itemIds }: Pick<Terms, "wholeShop" | "itemIds">, catalog: ExtrasCatalog) =>
  wholeShop ? catalog.options : catalog.options.filter((option) => itemIds.includes(option.itemId))

/** The worst order of these goods with the voucher. */
function worstWith(
  terms: Discount,
  order: { goods: Good[]; minSpend: number; gift?: number; needed?: Needed[] },
  catalog: ExtrasCatalog
): WorstOrder | null {
  const growsUntil = terms.percent ? (terms.amount * 100) / terms.percent : 0
  return worstOrder({ ...order, discount: (spend) => discountAt(terms, spend), growsUntil }, catalog)
}

/** The order with the voucher that earns the least. Null when a cost is unknown or something is not filled in. */
export const voucherOrder = (terms: Terms, catalog: ExtrasCatalog): WorstOrder | null =>
  worstWith(terms, { goods: goodsOf(terms, catalog), minSpend: terms.minSpend }, catalog)

/** Dates that are not picked yet overlap with everything. */
const isApart = ({ start, end }: Running, other: { startAt: string; endAt: string }) =>
  Date.parse(other.startAt) >= end.getTime() || Date.parse(other.endAt) <= start.getTime()
const covers = ({ wholeShop, itemIds }: Terms, itemId: number) => wholeShop || itemIds.includes(itemId)

/** The loss on an order that uses the voucher and gets the gift too, or null when there is none. */
export function stackedLoss(voucher: Running, gift: OpenGift, catalog: ExtrasCatalog): BasketResult | null {
  if (isApart(voucher, gift)) return null
  // Without shared products, each pays for itself.
  if (!gift.itemIds.some((itemId) => covers(voucher, itemId))) return null
  const isInside = gift.itemIds.every((itemId) => covers(voucher, itemId))
  // Spending enough for the gift is then enough for the voucher, and anything added only earns more.
  const giftDecides = isInside && voucher.percent === null && gift.minSpend >= voucher.minSpend
  const goods = giftDecides ? catalog.options.filter((option) => gift.itemIds.includes(option.itemId)) : goodsOf(voucher, catalog)
  const minSpend = isInside ? Math.max(voucher.minSpend, gift.minSpend) : voucher.minSpend
  return onlyLoss(worstWith(voucher, { goods, minSpend, gift: gift.giftCost }, catalog))
}

/** The loss on an order where a cheaper extra helps to reach the lowest spend, or null when there is none. */
export function stackedExtraLoss(voucher: Running, offer: OpenExtra, catalog: ExtrasCatalog): BasketResult | null {
  if (isApart(voucher, offer)) return null
  const extras = offer.extras
    .filter((extra) => extra.price > 0 && covers(voucher, extra.itemId))
    .map(({ label, price, cost }) => ({ label: `${label} as an extra`, price, cost, withAds: null }))
  if (extras.length === 0) return null
  const needed = catalog.options
    .filter((option) => offer.mainItemIds.includes(option.itemId) && option.cost !== null)
    .map((option) => ({ good: option, counts: covers(voucher, option.itemId) }))
  return onlyLoss(worstWith(voucher, { goods: [...goodsOf(voucher, catalog), ...extras], minSpend: voucher.minSpend, needed }, catalog))
}

/**
 * The loss on an order that uses the voucher on products at the bundle price,
 * or null when there is none. On the safe side: every piece of the bundle gets
 * the step's discount, and the lowest spend may be reached before it.
 */
export function stackedBundleLoss(voucher: Running, bundle: OpenBundle, catalog: ExtrasCatalog): BasketResult | null {
  if (isApart(voucher, bundle)) return null
  const isInBundle = (option: ExtraOption) => bundle.itemIds.includes(option.itemId)
  const goods = goodsOf(voucher, catalog).filter((option) => option.cost !== null)
  if (!goods.some(isInBundle)) return null
  const isInside = bundle.itemIds.every((itemId) => covers(voucher, itemId))
  return bundle.tiers.reduce<BasketResult | null>((worst, { pieces, percent }) => {
    const cheaper = goods.filter(isInBundle).map((option) => ({
      ...option,
      label: `${option.label} at ${percent}% off`,
      price: Math.floor((option.price * (100 - percent)) / 100),
    }))
    const allPieces = isInside ? pieces * Math.min(...cheaper.map((good) => good.price)) : 0
    const minSpend = Math.min(MAX_SPEND, Math.max(allPieces, Math.ceil((voucher.minSpend * (100 - percent)) / 100)))
    const others = goods.filter((option) => !isInBundle(option))
    const loss = onlyLoss(worstWith(voucher, { goods: [...others, ...cheaper], minSpend }, catalog))
    return loss && loss.left < (worst?.left ?? 0) ? loss : worst
  }, null)
}

/** The loss when an option that is sold out now comes back while the voucher runs, or null when there is none. */
export function restockLoss(terms: Terms, soldOut: ExtraOption[], catalog: ExtrasCatalog): BasketResult | null {
  const back = soldOut.filter((option) => option.cost !== null && covers(terms, option.itemId))
  if (back.length === 0) return null
  return onlyLoss(worstWith(terms, { goods: [...goodsOf(terms, catalog), ...back], minSpend: terms.minSpend }, catalog))
}

function checkTerms(draft: VoucherDraft, catalog: ExtrasCatalog): string[] {
  const { percent, amount, minSpend } = draft
  const isAmount = Number.isSafeInteger(amount) && amount > 0
  if (percent === null && !isAmount) return ["Enter the discount, in whole rupiah."]
  if (percent !== null && !(Number.isInteger(percent) && percent >= 1 && percent <= MAX_PERCENT)) {
    return [`The percentage must be 1 to ${MAX_PERCENT}, without decimals.`]
  }
  if (!isAmount) return ["Enter the maximum discount, in whole rupiah."]
  if (amount > MAX_SPEND) return [`The maximum discount cannot be more than ${formatCurrency(MAX_SPEND)}.`]
  if (!Number.isSafeInteger(minSpend) || minSpend < 1) return ["Enter the lowest spend, in whole rupiah."]
  if (minSpend > MAX_SPEND) return [`The lowest spend cannot be more than ${formatCurrency(MAX_SPEND)}.`]
  if (percent === null && minSpend <= amount) return ["The lowest spend must be above the discount."]
  if (percent !== null && amount < (minSpend * percent) / 100) {
    return [`The maximum discount must be at least ${formatCurrency(Math.ceil((minSpend * percent) / 100))}, which is ${percent}% of the lowest spend.`]
  }
  if (!draft.wholeShop && draft.itemIds.length === 0) return []
  const unknown = unknownProfit(draft.wholeShop ? null : draft.itemIds, catalog)
  if (unknown) return [unknown]
  const order = voucherOrder(draft, catalog)
  if (!order || order.left >= 0) return []
  return [
    `An order of ${order.basket} loses money with this voucher: about ${formatCurrency(-order.left)}. ` +
      "Raise the lowest spend or lower the discount.",
  ]
}

/** Everything that stops a voucher from being sent. The form and the server both use it. */
export function checkVoucher(draft: VoucherDraft, catalog: ExtrasCatalog, now: Date): string[] {
  const errors: string[] = []
  if (!draft.name.trim()) errors.push("Give the voucher a name.")
  else if (draft.name.length > NAME_MAX) errors.push(`A name can have ${NAME_MAX} letters. This one has ${draft.name.length}.`)
  if (!/^[A-Z0-9]{1,5}$/i.test(draft.code)) errors.push("The code needs 1 to 5 letters or digits.")

  const isOnSale = (itemId: number) => catalog.listings.some((row) => row.itemId === itemId)
  if (!draft.wholeShop && draft.itemIds.length === 0) errors.push("Pick the products, or the whole shop.")
  else if (!draft.itemIds.every(isOnSale)) errors.push("One of the products is not on sale in Shopee.")
  else errors.push(...checkTerms(draft, catalog))

  if (!(Number.isInteger(draft.quantity) && draft.quantity >= 1 && draft.quantity <= MAX_USES)) {
    errors.push(`The number of uses must be 1 to ${MAX_USES.toLocaleString("id-ID")}.`)
  }

  const wrongDates = checkQuickDates(draft, now, { maxDays: MAX_DAYS, tooLong: "Shopee allows at most 3 months." })
  return wrongDates ? [...errors, wrongDates] : errors
}

/** What an order paid for each product, before any voucher. */
export type RecentOrder = { sku: string; amount: number; quantity: number }[]
/** Orders with the offer's products, and those among them that bought enough. */
export type Reach = { orders: number; reached: number }

/** `goal` is a lowest spend, or a number of pieces. `skus` null is the whole shop. */
export function countReach(
  orders: RecentOrder[],
  skus: ReadonlySet<string> | null,
  goal: number,
  unit: "amount" | "quantity" = "amount"
): Reach {
  const bought = orders
    .map((lines) => lines.reduce((sum, line) => sum + (skus === null || skus.has(line.sku) ? line[unit] : 0), 0))
    .filter((total) => total > 0)
  return { orders: bought.length, reached: bought.filter((total) => total >= goal).length }
}

/** A first voucher: buyers of one of the two cheapest products get something off when they add the other. */
export function suggestVoucher(catalog: ExtrasCatalog): Terms | null {
  const [cheap, dearer] = catalog.listings
    .filter((listing) => listing.price !== null && !listing.hasUnlinked)
    .sort((a, b) => a.price! - b.price!)
  if (!cheap || !dearer) return null
  const minSpend = Math.floor((cheap.price! + dearer.price!) / SPEND_STEP) * SPEND_STEP
  const amount = Math.round((minSpend * SUGGESTED_SHARE) / AMOUNT_STEP) * AMOUNT_STEP
  if (minSpend <= dearer.price! || amount === 0) return null
  const terms: Terms = { wholeShop: false, itemIds: [cheap.itemId, dearer.itemId], percent: null, amount, minSpend }
  const order = voucherOrder(terms, catalog)
  return order && order.left >= 0 ? terms : null
}
