/** What sea freight costs, from box sizes and a forwarder's price per cubic metre. Pure. */

export type Box = { pieces: number; lengthCm: number; widthCm: number; heightCm: number }
/** `name` is what `missing` calls it; without one, the SKU. */
export type FreightProduct = {
  sku: string; name?: string; category: string | null; box: Box | null; boxVaries: boolean
  /** Filled into the spare room of the other boxes in its shipment. */
  shipsInside: boolean
}
export type FreightRate = { forwarder: string; category: string; ratePerM3: number }
/** What one full box of a product costs, not rounded. */
export type FreightBox = { cost: number; pieces: number; varies: boolean }
/** Boxes of one size really packed in one shipment, and every product in them: two colours can share a box. */
export type PackedBox = { skus: string[]; boxes: number; lengthCm: number; widthCm: number; heightCm: number }
/** Boxes of one size as they are counted. `volumeM3` is null without a box size, `boxes` when their number is only guessed. */
type ShippedBoxes = { products: FreightProduct[]; boxes: number | null; volumeM3: number | null }
/** `missing` says in plain sentences what is not known. An unknown cost is never 0. */
export type FreightResult = { amount: number; missing?: undefined } | { amount: null; missing: string[] }

/** The nudge keeps a half that floating point left just under it from rounding down. */
export const wholeRupiah = (amount: number) => Math.round(amount + 1e-6)

export function boxVolumeM3({ lengthCm, widthCm, heightCm }: { lengthCm: number; widthCm: number; heightCm: number }): number {
  return (lengthCm * widthCm * heightCm) / 1_000_000
}

const rateOf = (forwarder: string, category: string, rates: FreightRate[]) =>
  rates.find((rate) => rate.forwarder === forwarder && rate.category === category)?.ratePerM3 ?? null

/** A fixed box that is not full still goes as a whole one. */
const boxesFor = (quantity: number, pieces: number, varies: boolean) => (varies ? quantity / pieces : Math.ceil(quantity / pieces))

/** Products that ship inside others are priced as those: they only fill the spare room. */
export function decidesCategory(products: FreightProduct[]): FreightProduct[] {
  const others = products.filter((product) => !product.shipsInside)
  return others.length > 0 ? others : products
}

/**
 * The boxes of a shipment: whole ones for a fixed box, a share of a box for one that varies, none for a product inside
 * the others' boxes. PackedBox rows replace the estimate for every SKU they name.
 */
export function shippedBoxes(
  items: { sku: string; quantity: number }[], products: FreightProduct[], packed: PackedBox[] = [],
): ShippedBoxes[] {
  // Lines of one product share their boxes.
  const quantities = new Map<string, number>()
  for (const { sku, quantity } of items) quantities.set(sku, (quantities.get(sku) ?? 0) + quantity)

  const productOf = (sku: string): FreightProduct =>
    products.find((product) => product.sku === sku) ?? { sku, category: null, box: null, boxVaries: false, shipsInside: false }
  const hasOtherBoxes = [...quantities].some(([sku, quantity]) => quantity > 0 && !productOf(sku).shipsInside)

  const isPacked = new Set<string>()
  const typed = packed.flatMap((row) => {
    const inside = row.skus.filter((sku) => quantities.has(sku))
    for (const sku of inside) isPacked.add(sku)
    return inside.length === 0 ? [] : [{ products: inside.map(productOf), boxes: row.boxes, volumeM3: row.boxes * boxVolumeM3(row) }]
  })
  const usual = [...quantities].flatMap(([sku, quantity]): ShippedBoxes[] => {
    const product = productOf(sku)
    if (isPacked.has(sku) || (product.shipsInside && hasOtherBoxes)) return []
    const { box, boxVaries } = product
    if (!box) return [{ products: [product], boxes: null, volumeM3: null }]
    const boxes = boxesFor(quantity, box.pieces, boxVaries)
    return [{ products: [product], boxes: boxVaries ? null : boxes, volumeM3: boxes * boxVolumeM3(box) }]
  })
  return [...typed, ...usual]
}

/** What the forwarder asks for these boxes. */
export function freightCost(
  items: { sku: string; quantity: number }[], forwarder: string, products: FreightProduct[], rates: FreightRate[], packed: PackedBox[] = [],
): FreightResult {
  const missing = new Set<string>()
  let total = 0
  const nameOf = ({ sku, name = sku }: FreightProduct) => name
  function charge(volume: number, products: FreightProduct[]) {
    const deciding = decidesCategory(products)
    const unknown = deciding.filter(({ category }) => category === null)
    for (const product of unknown) missing.add(`${nameOf(product)} has no freight category`)
    const [category, ...others] = new Set(deciding.flatMap((product) => product.category ?? []))
    if (others.length > 0) missing.add(`${deciding.map(nameOf).join(" and ")} share a box but have different freight categories`)
    if (category === undefined || others.length > 0 || unknown.length > 0) return
    const rate = rateOf(forwarder, category, rates)
    if (rate === null) missing.add(`${forwarder} has no rate for ${category}`)
    else total += volume * rate
  }

  for (const { products: inside, volumeM3 } of shippedBoxes(items, products, packed)) {
    if (volumeM3 === null) missing.add(`${inside.map(nameOf).join(" and ")} has no box size`)
    charge(volumeM3 ?? 0, inside)
  }
  return missing.size > 0 ? { amount: null, missing: [...missing] } : { amount: wholeRupiah(total) }
}

export function freightBox({ category, box, boxVaries }: FreightProduct, forwarder: string, rates: FreightRate[]): FreightBox | null {
  const rate = category === null ? null : rateOf(forwarder, category, rates)
  return box === null || rate === null ? null : { cost: boxVolumeM3(box) * rate, pieces: box.pieces, varies: boxVaries }
}

/** The freight of an order of one product: the same as `freightCost` gives once the order is logged. */
export const boxFreight = (quantity: number, { cost, pieces, varies }: FreightBox) => wholeRupiah(boxesFor(quantity, pieces, varies) * cost)

/** One piece's share of a full box, for its profit and for Settings. An order is charged by `boxFreight`. */
export function freightPerUnit(product: FreightProduct, forwarder: string, rates: FreightRate[]): number | null {
  const box = freightBox(product, forwarder, rates)
  return box && box.cost / box.pieces
}

/** What keeps a product's own freight from being known, in plain sentences. */
export const missingFreight = (product: FreightProduct, forwarder: string, rates: FreightRate[]): string[] =>
  freightCost([{ sku: product.sku, quantity: 1 }], forwarder, [product], rates).missing ?? []

/**
 * The freight of one order at every forwarder, cheapest first. One without all the prices is left out and named:
 * an empty price is not 0.
 */
export function compareForwarders(
  items: { sku: string; quantity: number }[], products: FreightProduct[], rates: FreightRate[], usual: string,
): { options: { forwarder: string; amount: number }[]; leftOut: { forwarder: string; missing: string[] }[] } {
  const others = [...new Set(rates.map((rate) => rate.forwarder))].filter((forwarder) => forwarder !== usual).sort()
  const options: { forwarder: string; amount: number }[] = []
  const leftOut: { forwarder: string; missing: string[] }[] = []
  for (const forwarder of [usual, ...others]) {
    const { amount, missing } = freightCost(items, forwarder, products, rates)
    if (amount === null) leftOut.push({ forwarder, missing })
    else options.push({ forwarder, amount })
  }
  // A stable sort: at the same price the usual one stays first.
  return { options: options.sort((a, b) => a.amount - b.amount), leftOut }
}
