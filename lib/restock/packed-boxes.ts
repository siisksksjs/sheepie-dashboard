/** The form for the boxes really packed in one shipment. Pure, and the same in the browser and on the server. */
import { decidesCategory, type FreightProduct, type PackedBox } from "./freight"
import { sameName } from "./freight-rates"
import { boxNumber, CM_ERROR, nameText, whole, type Amount } from "./plan-forms"

type Items = { sku: string; quantity: number }[]

/** All the boxes of one size. Products can share it. */
export type BoxLineInput = { skus: string[]; boxes: Amount; lengthCm: Amount; widthCm: Amount; heightCm: Amount }
export type PackedBoxesInput = {
  /** The freight bill. */
  id: string
  /** None: back to the usual boxes. */
  lines: BoxLineInput[]
  /** By SKU, for products that have no freight category yet. */
  categories: Record<string, string>
}
export type LineErrors = Partial<Record<keyof BoxLineInput | "category", string>>
/** `lines` runs beside the form's lines. */
export type BoxErrors = { lines: LineErrors[]; form: string | null }
type Read =
  | { boxes: PackedBox[]; categories: { sku: string; category: string }[]; errors?: undefined }
  | { errors: BoxErrors; boxes?: undefined; categories?: undefined }

const MAX_BOXES = 100_000
const SIZES = ["lengthCm", "widthCm", "heightCm"] as const

const nameOf = ({ sku, name = sku }: FreightProduct) => name
const mustBePacked = (skus: string[], products: FreightProduct[]) => decidesCategory(products.filter(({ sku }) => skus.includes(sku)))

/**
 * What the form opens with. Products whose box varies share one line for each category: the volume is priced
 * together, so nobody has to know which colour is in which box.
 */
export function startingLines(items: Items, products: FreightProduct[], typed: PackedBox[] | null): BoxLineInput[] {
  if (typed && typed.length > 0) return typed.map((line) => ({ ...line, skus: [...line.skus] }))
  const skus = items.filter(({ quantity }) => quantity > 0).map(({ sku }) => sku)
  const fixed: BoxLineInput[] = []
  const open = new Map<string, BoxLineInput>()
  for (const { sku, category, box, boxVaries } of mustBePacked(skus, products)) {
    if (box && !boxVaries) {
      const pieces = items.reduce((sum, item) => sum + (item.sku === sku ? item.quantity : 0), 0)
      const { lengthCm, widthCm, heightCm } = box
      fixed.push({ skus: [sku], boxes: Math.ceil(pieces / box.pieces), lengthCm, widthCm, heightCm })
      continue
    }
    const key = category === null ? `sku ${sku}` : `category ${category}`
    const line = open.get(key)
    if (line) line.skus.push(sku)
    else open.set(key, { skus: [sku], boxes: "", lengthCm: "", widthCm: "", heightCm: "" })
  }
  return [...fixed, ...open.values()]
}

/** The products in one line without which it cannot be priced. */
export const needsCategory = (skus: string[], products: FreightProduct[]): FreightProduct[] =>
  mustBePacked(skus, products).filter(({ category }) => category === null)

/** `known`: the categories there are, for their spelling. */
export function readPackedBoxes(lines: unknown, categories: unknown, items: Items, products: FreightProduct[], known: string[]): Read {
  if (!Array.isArray(lines)) return { errors: { lines: [], form: "Enter the boxes again." } }
  const chosen = (categories ?? {}) as Record<string, unknown>
  const shipped = items.filter(({ quantity }) => quantity > 0).map(({ sku }) => sku)
  const boxes: PackedBox[] = []
  const newCategories = new Map<string, string>()

  const lineErrors = lines.map((input: unknown): LineErrors => {
    const line = (input ?? {}) as { [K in keyof BoxLineInput]?: unknown }
    const errors: LineErrors = {}
    const skus = Array.isArray(line.skus) ? [...new Set(line.skus as unknown[])].filter((sku) => typeof sku === "string") : []
    if (skus.length === 0 || !skus.every((sku) => shipped.includes(sku))) errors.skus = "Tick what is in these boxes."

    const missing: FreightProduct[] = []
    for (const product of needsCategory(skus, products)) {
      const typed = nameText(chosen[product.sku])
      if (typed === null) missing.push(product)
      else newCategories.set(product.sku, sameName(typed, [...known, ...newCategories.values()]))
    }
    if (missing.length > 0) errors.category = `Choose a freight category for ${missing.map(nameOf).join(" and ")}.`

    const deciding = mustBePacked(skus, products)
    const priced = new Set(deciding.flatMap(({ sku, category }) => category ?? newCategories.get(sku) ?? []))
    if (priced.size > 1) errors.skus = `${deciding.map(nameOf).join(" and ")} have different prices per m³. Give each its own boxes.`

    const count = whole(line.boxes, 1, MAX_BOXES)
    if (count === null) errors.boxes = "Enter a whole number of boxes, 1 or more."
    const [lengthCm, widthCm, heightCm] = SIZES.map((side) => {
      const size = boxNumber(line[side])
      if (size === null) errors[side] = CM_ERROR
      return size
    })
    if (count !== null && lengthCm !== null && widthCm !== null && heightCm !== null) {
      boxes.push({ skus, boxes: count, lengthCm, widthCm, heightCm })
    }
    return errors
  })

  const named = new Set(lines.flatMap((line) => (Array.isArray(line?.skus) ? line.skus : [])))
  const left = mustBePacked(shipped, products).filter(({ sku }) => !named.has(sku))
  const form = left.length > 0 ? `Say which boxes hold ${left.map(nameOf).join(" and ")}.` : null
  if (form !== null || lineErrors.some((errors) => Object.keys(errors).length > 0)) return { errors: { lines: lineErrors, form } }
  return { boxes, categories: [...newCategories].map(([sku, category]) => ({ sku, category })) }
}

/** The first thing wrong, for an answer in one sentence. */
export const firstBoxError = ({ lines, form }: BoxErrors): string =>
  lines.flatMap((errors) => Object.values(errors))[0] ?? form ?? "Enter the boxes again."

export const hasBoxErrors = ({ lines, form }: BoxErrors): boolean => form !== null || lines.some((errors) => Object.values(errors).some(Boolean))
