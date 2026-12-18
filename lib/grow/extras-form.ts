import { addDays, jakartaDate } from "./dates"
import type { Draft, ExtrasCatalog } from "./extras"
import { formatDay } from "./format"

const DEFAULT_DAYS = 14
const JAKARTA_MS = 7 * 3_600_000

/** What an offer can be started from: a suggestion or an older offer. */
export type DraftStart = Pick<Draft, "mainItemIds" | "extras"> & Partial<Pick<Draft, "name" | "perOrder" | "minSpend">>

/** "Rp 179.000" and "179000" are both 179,000. */
export function parseRupiah(text: string): number {
  return Number(text.replace(/\D/g, ""))
}

/** A typed whole number; dots or commas only as thousands. Anything else, such as 7,5, is NaN rather than 75. */
export function parseWhole(text: string): number {
  const trimmed = text.trim()
  if (trimmed === "") return 0
  return /^\d{1,3}([.,]\d{3})+$|^\d+$/.test(trimmed) ? Number(trimmed.replace(/[.,]/g, "")) : NaN
}

/** A date and time field holds no time zone; here it is always Jakarta. Empty stays empty. */
export function fromJakartaInput(value: string): string {
  const at = new Date(`${value}:00+07:00`)
  return Number.isNaN(at.getTime()) ? "" : at.toISOString()
}

export function toJakartaInput(iso: string): string {
  return iso ? new Date(Date.parse(iso) + JAKARTA_MS).toISOString().slice(0, 16) : ""
}

/** `from` is what the link to a form asks for: the suggestion, the ID of an older offer, or nothing. */
export function startFrom(
  from: string | string[] | undefined,
  suggestion: DraftStart | null,
  offers: (Pick<Draft, "id" | "name" | "extras" | "perOrder" | "minSpend"> & { mainItems: { itemId: number }[] })[]
): DraftStart | null {
  if (from === "suggestion") return suggestion
  const offer = offers.find(({ id }) => id === from)
  if (!offer) return null
  const { name, extras, perOrder, minSpend, mainItems } = offer
  return { name, extras, perOrder, minSpend, mainItemIds: mainItems.map((item) => item.itemId) }
}

/** The products of an older offer that are still on sale. */
function stillOnSale(from: DraftStart | null, catalog: ExtrasCatalog): Pick<Draft, "mainItemIds" | "extras"> {
  return {
    mainItemIds: (from?.mainItemIds ?? []).filter((itemId) => catalog.listings.some((row) => row.itemId === itemId)),
    extras: (from?.extras ?? [])
      .filter((extra) => catalog.options.some((row) => row.itemId === extra.itemId && row.modelId === extra.modelId))
      .map(({ itemId, modelId, price }) => ({ itemId, modelId, price })),
  }
}

/** A gift deal is for one moment, so its dates start empty. A lowest spend of 0 is not filled in yet. */
export function firstGift(id: string, from: DraftStart | null, catalog: ExtrasCatalog, now: Date): Draft {
  const { mainItemIds, extras } = stillOnSale(from, catalog)
  return {
    id,
    name: from?.name ?? `Gift ${formatDay(jakartaDate(now))}`,
    mainItemIds,
    extras: extras.map((extra) => ({ ...extra, price: 0 })),
    perOrder: 1,
    minSpend: from?.minSpend ?? 0,
    startAt: "",
    endAt: "",
  }
}

export function firstDraft(id: string, from: DraftStart | null, catalog: ExtrasCatalog, now: Date): Draft {
  const today = jakartaDate(now)
  return {
    id,
    name: from?.name ?? `Extras ${formatDay(today)}`,
    ...stillOnSale(from, catalog),
    perOrder: from?.perOrder ?? 1,
    minSpend: null,
    startAt: null,
    endAt: fromJakartaInput(`${addDays(today, DEFAULT_DAYS)}T23:59`),
  }
}
