import { addDays, jakartaDate } from "./dates"
import type { ExtrasCatalog } from "./extras"
import { fromJakartaInput } from "./extras-form"
import { formatDay } from "./format"
import type { VoucherDraft } from "./vouchers"

const DEFAULT_DAYS = 14
const DEFAULT_USES = 100
const LETTERS = ["", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]

type Copied = Pick<VoucherDraft, "name" | "percent" | "amount" | "minSpend" | "shown" | "quantity">
/** What a voucher can be started from: a suggestion or an older voucher. */
export type VoucherStart = Pick<VoucherDraft, "wholeShop" | "itemIds" | "percent" | "amount" | "minSpend"> & Partial<Copied>

/** The day and month, with a letter when that code is used. Saved codes have the shop's letters in front. */
export function freeCode(today: string, used: string[]): string {
  const day = today.slice(8, 10) + today.slice(5, 7)
  return day + (LETTERS.find((letter) => !used.some((code) => code.endsWith(day + letter))) ?? "")
}

/** `from` is what the link to the form asks for: the suggestion, the ID of an older voucher, or nothing. */
export function voucherFrom(
  from: string | string[] | undefined,
  suggestion: VoucherStart | null,
  vouchers: (Copied & { id: string; items: { itemId: number }[] | null })[]
): VoucherStart | null {
  if (from === "suggestion") return suggestion
  const voucher = vouchers.find(({ id }) => id === from)
  if (!voucher) return null
  const { name, items, percent, amount, minSpend, shown, quantity } = voucher
  return { name, wholeShop: items === null, itemIds: (items ?? []).map((item) => item.itemId), percent, amount, minSpend, shown, quantity }
}

/** An amount or lowest spend of 0 is not filled in yet. */
export function firstVoucher(id: string, from: VoucherStart | null, catalog: ExtrasCatalog, usedCodes: string[], now: Date): VoucherDraft {
  const today = jakartaDate(now)
  return {
    id,
    name: from?.name ?? `Voucher ${formatDay(today)}`,
    code: freeCode(today, usedCodes),
    wholeShop: from?.wholeShop ?? false,
    itemIds: (from?.itemIds ?? []).filter((itemId) => catalog.listings.some((row) => row.itemId === itemId)),
    shown: from?.shown ?? "everyone",
    percent: from?.percent ?? null,
    amount: from?.amount ?? 0,
    minSpend: from?.minSpend ?? 0,
    quantity: from?.quantity ?? DEFAULT_USES,
    startAt: null,
    endAt: fromJakartaInput(`${addDays(today, DEFAULT_DAYS)}T23:59`),
  }
}
