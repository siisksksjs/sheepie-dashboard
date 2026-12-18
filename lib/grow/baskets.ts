import type { ExtraOption, ExtrasCatalog } from "./extras"

/** Far above any order so far, so more is a typing mistake. */
export const MAX_SPEND = 20_000_000
/** Prices are compared in steps of at least this much rupiah, to keep the sums short. */
const MIN_MONEY_STEP = 100

export type Good = Pick<ExtraOption, "label" | "price" | "cost" | "withAds">
/** An order, and what is left of it after the fee and all costs. */
export type BasketResult = { basket: string; left: number }
export type WorstOrder = BasketResult & {
  /** The worst order that an ad brought; null when no ad cost is known. */
  withAd: BasketResult | null
}

/** A product that must be in the order. `counts` says whether the voucher is also for it. */
export type Needed = { good: Good; counts: boolean }

function commonStep(prices: number[]): number {
  const divide = (a: number, b: number): number => (b === 0 ? a : divide(b, a % b))
  return Math.max(MIN_MONEY_STEP, prices.reduce(divide))
}

/** What the ad costs that brought an order of this product, or null when that is unknown. */
export function adCostOf({ withAds, cost }: Good, { feeRate, packagingCost }: Pick<ExtrasCatalog, "feeRate" | "packagingCost">): number | null {
  return withAds === null || cost === null ? null : Math.max(0, withAds * (1 - feeRate) - cost - packagingCost)
}

/** "1 x Mask and 2 x Plug", the dearest first. */
export function basketText(goods: Good[]): string {
  const units = new Map<string, { count: number; price: number }>()
  for (const { label, price } of goods) units.set(label, { count: (units.get(label)?.count ?? 0) + 1, price })
  return [...units]
    .sort(([, a], [, b]) => b.price - a.price)
    .map(([label, { count }]) => `${count} x ${label}`)
    .join(" and ")
}

/** The result when it is a loss. */
export const onlyLoss = (order: BasketResult | null): BasketResult | null =>
  order && order.left < 0 ? { basket: order.basket, left: order.left } : null

/**
 * The order of at least `minSpend` that earns the least, also as a mix of
 * products. Null when a cost is unknown. `gift` is what a free product costs.
 * `discount` is what a voucher takes off, and `growsUntil` the spend from
 * which it stays the same. With `needed`, the order has at least one of those.
 * Exact while every product earns money by itself. One that does not loses more
 * with every piece, voucher or not; the offer check warns about such prices.
 */
export function worstOrder(
  { goods, minSpend, gift = 0, discount = () => 0, growsUntil = 0, needed }: {
    goods: Good[]
    minSpend: number
    gift?: number
    discount?: (spend: number) => number
    growsUntil?: number
    needed?: Needed[]
  },
  { feeRate, packagingCost }: Pick<ExtrasCatalog, "feeRate" | "packagingCost">
): WorstOrder | null {
  if (!(minSpend > 0 && minSpend <= MAX_SPEND) || goods.length === 0) return null
  if (needed?.length === 0) return null
  const all = [...goods, ...(needed ?? []).map(({ good }) => good)]
  if (all.some((good) => good.cost === null || good.price <= 0)) return null

  const keep = 1 - feeRate
  const step = commonStep(all.map((good) => good.price))
  const sizeOf = (good: Good) => Math.ceil(good.price / step)
  const earnOf = (good: Good) => good.price * keep - good.cost!
  const sizes = goods.map(sizeOf)
  const earns = goods.map(earnOf)
  const adCosts = goods.map((good) => adCostOf(good, { feeRate, packagingCost }))

  // least[n] is the least that products worth exactly n steps can earn, and last[n] one of those products.
  const goal = Math.ceil(minSpend / step)
  const top = Math.max(goal, Math.ceil(Math.min(growsUntil, MAX_SPEND) / step)) + Math.max(...all.map(sizeOf))
  const least = new Float64Array(top + 1).fill(Infinity)
  const last = new Int32Array(top + 1)
  least[0] = 0
  for (let n = 1; n <= top; n++) {
    for (let i = 0; i < goods.length; i++) {
      if (n < sizes[i]) continue
      const sum = earns[i] + least[n - sizes[i]]
      if (sum < least[n]) {
        least[n] = sum
        last[n] = i
      }
    }
  }

  type Start = { good: Good; size: number; earns: number }
  const nothing: Start[] = [{ good: { label: "", price: 0, cost: 0, withAds: null }, size: 0, earns: 0 }]
  const starts = needed?.map(({ good, counts }) => ({ good, size: counts ? sizeOf(good) : 0, earns: earnOf(good) })) ?? nothing
  const adStarts = goods.flatMap((good, i) => (adCosts[i] === null ? [] : [{ good, size: sizes[i], earns: earns[i] - adCosts[i]! }]))

  /** The worst order that begins with one of `from`. */
  const find = (from: Start[]): BasketResult | null => {
    let worst: { n: number; start: Start; left: number } | null = null
    for (let n = goal; n <= top; n++) {
      const costs = discount(n * step) * keep + gift + packagingCost
      for (const start of from) {
        if (n < start.size) continue
        const left = start.earns + least[n - start.size] - costs
        if (left < (worst?.left ?? Infinity)) worst = { n, start, left }
      }
    }
    if (!worst) return null
    const basket = worst.start.good.price > 0 ? [worst.start.good] : []
    for (let rest = worst.n - worst.start.size; rest > 0; rest -= sizes[last[rest]]) basket.push(goods[last[rest]])
    return { basket: basketText(basket), left: Math.round(worst.left) }
  }

  const worst = find(starts)
  return worst && { ...worst, withAd: find(adStarts) }
}

/** Why the profit of these products cannot be worked out, or null when it can. `itemIds` null is the whole shop. */
export function unknownProfit(itemIds: number[] | null, catalog: ExtrasCatalog): string | null {
  const isIn = (row: { itemId: number }) => itemIds === null || itemIds.includes(row.itemId)
  const unlinked = catalog.listings.find((row) => row.hasUnlinked && isIn(row))
  if (unlinked) return `${unlinked.label} has options that are not linked to a product, so the profit is unknown. Link them in Settings first.`
  const unknown = catalog.options.find((row) => row.cost === null && isIn(row))
  if (unknown) return `${unknown.label} has no product cost, so the profit is unknown. Add it in Products first.`
  return null
}
