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

function commonStep(prices: number[]): number {
  const divide = (a: number, b: number): number => (b === 0 ? a : divide(b, a % b))
  return Math.max(MIN_MONEY_STEP, prices.reduce(divide))
}

/**
 * The order of at least `minSpend` that earns the least, also as a mix of
 * products. Null when a cost is unknown. `gift` is what a free product costs.
 * `discount` is what a voucher takes off, and `growsUntil` the spend from
 * which it stays the same.
 */
export function worstOrder(
  { goods, minSpend, gift = 0, discount = () => 0, growsUntil = 0 }: {
    goods: Good[]
    minSpend: number
    gift?: number
    discount?: (spend: number) => number
    growsUntil?: number
  },
  { feeRate, packagingCost }: Pick<ExtrasCatalog, "feeRate" | "packagingCost">
): WorstOrder | null {
  if (!(minSpend > 0 && minSpend <= MAX_SPEND) || goods.length === 0) return null
  if (goods.some((good) => good.cost === null || good.price <= 0)) return null

  const keep = 1 - feeRate
  const step = commonStep(goods.map((good) => good.price))
  const sizes = goods.map((good) => Math.ceil(good.price / step))
  const earns = goods.map((good) => good.price * keep - good.cost!)
  const adCosts = goods.map(({ withAds, cost }) => (withAds === null ? null : Math.max(0, withAds * keep - cost! - packagingCost)))

  // least[n] is the least that products worth exactly n steps can earn, and last[n] one of those products.
  const goal = Math.ceil(minSpend / step)
  const top = Math.max(goal, Math.ceil(Math.min(growsUntil, MAX_SPEND) / step)) + Math.max(...sizes)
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

  /** `first` is the product an ad brought, or null. */
  const describe = (n: number, first: number | null, left: number): BasketResult => {
    const units = new Map<number, number>(first === null ? [] : [[first, 1]])
    for (let rest = first === null ? n : n - sizes[first]; rest > 0; rest -= sizes[last[rest]]) {
      units.set(last[rest], (units.get(last[rest]) ?? 0) + 1)
    }
    const basket = [...units]
      .sort(([a], [b]) => sizes[b] - sizes[a])
      .map(([good, count]) => `${count} x ${goods[good].label}`)
      .join(" and ")
    return { basket, left: Math.round(left) }
  }

  let worst = { n: 0, left: Infinity }
  let worstAd = { n: 0, first: 0, left: Infinity }
  for (let n = goal; n <= top; n++) {
    const costs = discount(n * step) * keep + gift + packagingCost
    if (least[n] - costs < worst.left) worst = { n, left: least[n] - costs }
    for (let i = 0; i < goods.length; i++) {
      const adCost = adCosts[i]
      if (adCost === null || n < sizes[i]) continue
      const left = earns[i] - adCost + least[n - sizes[i]] - costs
      if (left < worstAd.left) worstAd = { n, first: i, left }
    }
  }
  return {
    ...describe(worst.n, null, worst.left),
    withAd: worstAd.left === Infinity ? null : describe(worstAd.n, worstAd.first, worstAd.left),
  }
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
