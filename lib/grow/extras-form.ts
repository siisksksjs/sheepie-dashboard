import { addDays, jakartaDate } from "./dates"
import type { Draft, ExtrasCatalog } from "./extras"
import { formatDay } from "./format"

const DEFAULT_DAYS = 14
const JAKARTA_MS = 7 * 3_600_000

/** What an offer can be started from: a suggestion or an older offer. */
export type DraftStart = Pick<Draft, "mainItemIds" | "extras"> & Partial<Pick<Draft, "name" | "perOrder">>

/** "Rp 179.000" and "179000" are both 179,000. */
export function parseRupiah(text: string): number {
  return Number(text.replace(/\D/g, ""))
}

/** A date and time field holds no time zone; here it is always Jakarta. Empty stays empty. */
export function fromJakartaInput(value: string): string {
  const at = new Date(`${value}:00+07:00`)
  return Number.isNaN(at.getTime()) ? "" : at.toISOString()
}

export function toJakartaInput(iso: string): string {
  return iso ? new Date(Date.parse(iso) + JAKARTA_MS).toISOString().slice(0, 16) : ""
}

export function firstDraft(id: string, from: DraftStart | null, catalog: ExtrasCatalog, now: Date): Draft {
  const today = jakartaDate(now)
  return {
    id,
    name: from?.name ?? `Extras ${formatDay(today)}`,
    mainItemIds: (from?.mainItemIds ?? []).filter((itemId) => catalog.listings.some((row) => row.itemId === itemId)),
    extras: (from?.extras ?? [])
      .filter((extra) => catalog.options.some((row) => row.itemId === extra.itemId && row.modelId === extra.modelId))
      .map(({ itemId, modelId, price }) => ({ itemId, modelId, price })),
    perOrder: from?.perOrder ?? 1,
    startAt: null,
    endAt: fromJakartaInput(`${addDays(today, DEFAULT_DAYS)}T23:59`),
  }
}
