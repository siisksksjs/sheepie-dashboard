/** The table of prices per cubic metre: what it shows, and what a save changes. Pure. An empty cell is no price, never 0. */
import type { FreightRate } from "./freight"
import { nameText, whole, type Amount, type Parsed } from "./plan-forms"
import { rupiahText } from "./plan-text"
import { formatCurrency } from "@/lib/utils"

export type RateInput = {
  forwarder: string
  category: string
  /** Blank: no price. */
  price: Amount | null
  /** The owner looked at a very low price and meant it. */
  confirmed?: boolean
}
export type RateChange = { forwarder: string; category: string; ratePerM3: number | null; confirmed?: true }

const MAX_RATE = 999_999_999
/** Below this, zeros are most likely missing: freight would seem to cost almost nothing. */
const LOW_RATE = 100_000
const PRICE_ERROR = "Whole rupiah above 0, or empty."

export const cellKey = (forwarder: string, category: string) => `${forwarder}\n${category}`

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** The spelling a name already has, or the name itself. */
export const sameName = (name: string, known: string[]): string => known.find((other) => same(other, name)) ?? name.trim()

/** Also lists a category that a product needs but that nobody prices. */
export function rateTable(rates: FreightRate[], productCategories: (string | null)[], usual: string) {
  const others = new Set(rates.map((rate) => rate.forwarder).filter((forwarder) => forwarder !== usual))
  const categories = new Set([...rates.map((rate) => rate.category), ...productCategories.flatMap((category) => category ?? [])])
  return {
    forwarders: [usual, ...[...others].sort()],
    categories: [...categories].sort(),
    prices: Object.fromEntries(rates.map((rate) => [cellKey(rate.forwarder, rate.category), rate.ratePerM3])) as Record<string, number | undefined>,
  }
}

const inTable = (name: string) => `${name} is already in the table.`
const lastPriceError = (usual: string) => `${usual} is your usual forwarder and needs at least one price.`

/** True when the changes take the usual forwarder's last price away. */
function losesLastPrice(changes: RateChange[], rates: FreightRate[], usual: string): boolean {
  const left = new Set(rates.filter((rate) => rate.forwarder === usual).map((rate) => rate.category))
  const had = left.size > 0
  for (const { forwarder, category, ratePerM3 } of changes) {
    if (forwarder !== usual) continue
    if (ratePerM3 === null) left.delete(category)
    else left.add(category)
  }
  return had && left.size === 0
}

export type Added = { key: string; name: string }
/** What was typed. `cells` by `cellKey` of names, or of the keys of what is being added. */
export type RateDraft = {
  forwarders: Added[]
  categories: Added[]
  cells: Record<string, string>
  /** By cell, the very low price that was confirmed: another one has to be confirmed again. */
  confirmed?: Record<string, number>
}
/** A price to confirm. `key` is its cell. */
export type LowRate = { key: string; forwarder: string; category: string; ratePerM3: number }

/** The changes to save, or what is wrong, by cell and by the key of what is being added. */
export function readRateDraft(
  { forwarders, categories, cells, confirmed = {} }: RateDraft, rates: FreightRate[], productCategories: (string | null)[], usual: string,
): { changes: RateChange[]; errors?: undefined; low?: undefined } | { errors: Record<string, string>; low?: LowRate[]; changes?: undefined } {
  const table = rateTable(rates, productCategories, usual)
  const errors: Record<string, string> = {}
  const changes: RateChange[] = []
  const low: LowRate[] = []
  const typed = (key: string) => rupiahText(cells[key] ?? "")

  // `isTwin`: added, but in the table by now. A save that stopped halfway leaves it in the form too.
  function names(known: string[], added: Added[], hasPrice: (key: string) => boolean) {
    const taken = [...known]
    const named = known.map((name) => ({ key: name, name, isAdded: false, isTwin: false }))
    for (const { key, name: text } of added) {
      const name = nameText(text)
      const twin = name && taken.find((other) => same(other, name))
      if (twin && known.includes(twin) && hasPrice(key) && !named.some((other) => other.isTwin && other.name === twin)) {
        named.push({ key, name: twin, isAdded: true, isTwin: true })
        continue
      }
      if (name === null && text.trim() === "" && !hasPrice(key)) continue
      if (name === null) errors[key] = text.trim() === "" ? "Enter a name." : "Use 60 characters or fewer."
      else if (twin) errors[key] = inTable(twin)
      else if (!hasPrice(key)) errors[key] = `Enter at least one price for ${name}.`
      if (name !== null) taken.push(name)
      named.push({ key, name: name ?? "", isAdded: true, isTwin: false })
    }
    return named
  }
  const rowKeys = [...table.forwarders, ...forwarders.map(({ key }) => key)]
  const columnKeys = [...table.categories, ...categories.map(({ key }) => key)]
  const rows = names(table.forwarders, forwarders, (row) => columnKeys.some((column) => typed(cellKey(row, column)) !== ""))
  const columns = names(table.categories, categories, (column) => rowKeys.some((row) => typed(cellKey(row, column)) !== ""))

  let lastCleared = ""
  for (const row of rows) {
    for (const column of columns) {
      const key = cellKey(row.key, column.key)
      if (cells[key] === undefined) continue
      const text = typed(key)
      const price = text === "" ? null : whole(text, 1, MAX_RATE)
      // Nothing to take away: the cell only came with what is being added.
      if (text === "" && (row.isAdded || column.isAdded)) continue
      const stored = table.prices[cellKey(row.name, column.name)] ?? null
      const twin = row.isTwin ? row : column.isTwin ? column : null
      const other = twin && changes.find((change) => change.forwarder === row.name && change.category === column.name)
      if (text !== "" && price === null) errors[key] = PRICE_ERROR
      // It may fill what is empty, but not change a price there is.
      else if (twin && ((stored !== null && stored !== price) || (other && other.ratePerM3 !== price))) errors[twin.key] = inTable(twin.name)
      else if (price !== stored && !other) {
        const isLow = price !== null && price < LOW_RATE
        changes.push({ forwarder: row.name, category: column.name, ratePerM3: price, ...(isLow ? { confirmed: true } : {}) })
        if (isLow && confirmed[key] !== price) {
          errors[key] = `${formatCurrency(price)} is very low. Confirm it below.`
          low.push({ key, forwarder: row.name, category: column.name, ratePerM3: price })
        }
        if (price === null && row.key === usual) lastCleared = key
      }
    }
  }
  if (losesLastPrice(changes, rates, usual)) errors[lastCleared] = lastPriceError(usual)
  if (Object.keys(errors).length === 0) return { changes }
  return low.length > 0 ? { errors, low } : { errors }
}

export function parseRates(input: unknown): Parsed<RateChange[]> {
  if (!Array.isArray(input)) return { error: "Enter the prices again." }
  const changes: RateChange[] = []
  for (const row of input as unknown[]) {
    const { forwarder, category, price, confirmed } = (row ?? {}) as { [K in keyof RateInput]?: unknown }
    const [who, what] = [nameText(forwarder), nameText(category)]
    if (who === null || what === null) return { error: "Name both the forwarder and the category." }
    const ratePerM3 = price === null || price === "" ? null : whole(price, 1, MAX_RATE)
    if (ratePerM3 === null && price !== null && price !== "") {
      return { error: `The price of ${who} for ${what} must be whole rupiah above 0. Leave it empty if there is none.` }
    }
    if (ratePerM3 !== null && ratePerM3 < LOW_RATE && confirmed !== true) {
      return { error: `${who} for ${what} reads as ${formatCurrency(ratePerM3)} per m³, which is very low. Confirm it, or type the full price.` }
    }
    if (changes.some((other) => other.forwarder === who && other.category === what)) return { error: "Enter each price once." }
    changes.push({ forwarder: who, category: what, ratePerM3 })
  }
  return { value: changes }
}

/** The table's two rules, for the server: it may hold other prices by now than the page showed. */
export function ratesProblem(changes: RateChange[], rates: FreightRate[], productCategories: (string | null)[], usual: string): string | null {
  const table = rateTable(rates, productCategories, usual)
  for (const { forwarder, category } of changes) {
    for (const [name, known] of [[forwarder, table.forwarders], [category, table.categories]] as const) {
      const twin = known.find((other) => same(other, name))
      if (twin !== undefined && twin !== name) return inTable(twin)
    }
  }
  return losesLastPrice(changes, rates, usual) ? lastPriceError(usual) : null
}
