import { MAX_PERCENT, type BundleDraft } from "./bundles"
import { addDays, jakartaDate } from "./dates"
import type { ExtrasCatalog } from "./extras"
import { fromJakartaInput } from "./extras-form"
import { formatDay } from "./format"
import type { Tier } from "./vouchers"

const DEFAULT_DAYS = 14
const DEFAULT_SETS = 10
const STEP_PERCENT = 5

/** What a bundle can be started from: a suggestion or an older bundle. */
export type BundleStart = Pick<BundleDraft, "itemIds" | "tiers"> & Partial<Pick<BundleDraft, "name" | "maxSets">>

/** `from` is what the link to the form asks for: the suggestion, the ID of an older bundle, or nothing. */
export function bundleFrom(
  from: string | string[] | undefined,
  suggestion: BundleStart | null,
  bundles: (Pick<BundleDraft, "id" | "name" | "tiers" | "maxSets"> & { items: { itemId: number }[] })[]
): BundleStart | null {
  if (from === "suggestion") return suggestion
  const bundle = bundles.find(({ id }) => id === from)
  if (!bundle) return null
  const { name, items, tiers, maxSets } = bundle
  return { name, itemIds: items.map((item) => item.itemId), tiers, maxSets }
}

export function firstBundle(id: string, from: BundleStart | null, catalog: ExtrasCatalog, now: Date): BundleDraft {
  const today = jakartaDate(now)
  return {
    id,
    name: from?.name ?? `Bundle ${formatDay(today)}`,
    itemIds: (from?.itemIds ?? []).filter((itemId) => catalog.listings.some((row) => row.itemId === itemId)),
    tiers: from?.tiers ?? [{ pieces: 2, percent: 5 }],
    maxSets: from?.maxSets ?? DEFAULT_SETS,
    startAt: null,
    endAt: fromJakartaInput(`${addDays(today, DEFAULT_DAYS)}T23:59`),
  }
}

/** One more step, for one piece more and a little more off. */
export function addTier(tiers: Tier[]): Tier[] {
  const last = tiers[tiers.length - 1]
  return [...tiers, { pieces: last.pieces + 1, percent: Math.min(MAX_PERCENT, last.percent + STEP_PERCENT) }]
}
