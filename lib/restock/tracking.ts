/** What the forwarder's public tracking says of a shipment. Pure, and the same for the page and the daily reading. */
import { daysInclusive, jakartaDate } from "@/lib/grow/dates"
import type { InventoryPurchaseBatch, RestockTrackingRow } from "@/lib/types/database.types"

import { decidesCategory, shippedBoxes } from "./freight"
import { sameName } from "./freight-rates"
import { goodsProducts } from "./plan-bills"
import type { RestockPlanData } from "./plan-query"
import { dayText } from "./plan-text"

/** The steps of one receipt, in the order they happen. `stage`: the group of the shipment on the page. */
export const STEPS = [
  { column: "china_on", stage: "china", label: "At China warehouse" },
  { column: "container_on", stage: "china", label: "In the container" },
  { column: "shipped_on", stage: "ship", label: "On the way to Indonesia" },
  { column: "jakarta_on", stage: "jakarta", label: "In Jakarta" },
  { column: "jakarta_warehouse_on", stage: "jakarta", label: "At Jakarta warehouse" },
  { column: "delivered_on", stage: "delivered", label: "Delivered" },
] as const satisfies { column: keyof RestockTrackingRow; stage: string; label: string }[]

export const NOT_FOUND = "Receipt not found. Check the number, or wait until Antara has the goods."

/** The only forwarder whose tracking is read. */
const TRACKED = "Antara"
/** Without a reading for more days than this, the page says so. */
const OLD_DAYS = 2
/** Their words for a category, where they are not ours. */
const CATEGORY_WORDS: [RegExp, string][] = [[/^BARANG UMUM$/i, "Umum"], [/^SEMI-GARMENT/i, "Semi Garment"]]

/** Spaces and lower case put right. Null when it cannot be a receipt number. */
export function parseReceipt(typed: unknown): string | null {
  if (typeof typed !== "string") return null
  const receipt = typed.replace(/[\s\p{Cf}]/gu, "").toUpperCase()
  return /^[A-Z0-9]{6,16}$/.test(receipt) ? receipt : null
}

const lastOf = (days: (string | null)[]) => days.flatMap((day) => day ?? []).sort().at(-1) ?? null

/**
 * Where a shipment is by all its receipts: the least far one counts. `step` is null while one of them is in no
 * warehouse yet. `chinaOn` is the day the last of them reached China, once every one has.
 */
export function placeOf(receipts: RestockTrackingRow[]): { step: (typeof STEPS)[number] | null; since: string | null; chinaOn: string | null } {
  const reached = receipts.map((receipt) => STEPS.findLastIndex(({ column }) => Boolean(receipt[column])))
  const least = Math.min(...reached)
  const step = receipts.length > 0 && least >= 0 ? STEPS[least] : null
  return {
    step,
    since: step && lastOf(receipts.filter((_, i) => reached[i] === least).map((receipt) => receipt[step.column])),
    chinaOn: receipts.every((receipt) => Boolean(receipt.china_on)) ? lastOf(receipts.map((receipt) => receipt.china_on)) : null,
  }
}

/** The forwarder's own page for one receipt. */
export const trackingPage = (receipt: string) => `https://antaralogistic.com/tracking-resi-antara-logistic/?r=${encodeURIComponent(receipt)}`

export function checkedText(checkedAt: string | null, today: string): string {
  if (checkedAt === null) return "Not read yet"
  const at = new Date(checkedAt)
  // Jakarta is UTC+7 all year.
  const time = new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(11, 16)
  return `Checked ${dayText(jakartaDate(at), today)}, ${time}`
}

/** For the closed row: why what it says of the place may be old or missing. */
export function trackingNote(receipts: RestockTrackingRow[], today: string): string | null {
  const unread = receipts.filter((receipt) => receipt.checked_at === null)
  const unknown = unread.find((receipt) => receipt.problem === NOT_FOUND)
  if (unknown) return `Receipt ${unknown.receipt} not found`
  if (unread.length > 0) return "Tracking not read yet"
  const [oldest] = receipts.flatMap((receipt) => (receipt.checked_at ? [jakartaDate(new Date(receipt.checked_at))] : [])).sort()
  return oldest !== undefined && daysInclusive(oldest, today) - 1 > OLD_DAYS ? `Tracking not updated since ${dayText(oldest, today)}` : null
}

const freightBillsOf = (batchId: string, { payments, recentlyInBalance }: Pick<RestockPlanData, "payments" | "recentlyInBalance">) =>
  [...payments, ...recentlyInBalance].filter((payment) => payment.kind === "freight" && payment.batchId === batchId)

/** Whether the goods go with the forwarder whose tracking is read. Without a plan that is not known, so he may say it. */
export function canTrack(batchId: string, plan: Pick<RestockPlanData, "payments" | "recentlyInBalance" | "settings"> | null | undefined): boolean {
  if (!plan) return true
  const forwarder = freightBillsOf(batchId, plan).find((bill) => bill.forwarder)?.forwarder
  return (forwarder ?? plan.settings.default_forwarder) === TRACKED
}

const cubic = (volume: number) => `${volume.toFixed(3)} m³`
const total = (values: (number | null)[]): number | null =>
  values.length > 0 && values.every((value) => value !== null) ? values.reduce<number>((sum, value) => sum + Number(value), 0) : null

/**
 * Where the category or the size that the forwarder recorded is worse than what our freight is worked out from. The
 * category comes first, because it changes the price. Ours stays the basis of every amount. Without ours there is
 * nothing to say.
 */
export function sizeNotes(
  receipts: RestockTrackingRow[],
  shipment: Pick<InventoryPurchaseBatch, "id" | "shipping_mode"> & { items: { sku: string; quantity: number }[] },
  plan: Pick<RestockPlanData, "payments" | "recentlyInBalance" | "shipmentsWithoutFreight" | "productRows" | "freightRates" | "names"> | null | undefined,
): string[] {
  // Freight by air is not worked out from boxes.
  if (!plan || receipts.length === 0 || shipment.shipping_mode === "air") return []
  const { forwarder } = receipts[0]
  const bills = freightBillsOf(shipment.id, plan)
  const typed = bills.find((bill) => bill.boxes?.length)?.boxes ?? []
  const ours = shippedBoxes(shipment.items, goodsProducts(shipment.items, { rows: plan.productRows, names: plan.names }), typed)
  // A bill that is neither listed nor missing was paid long ago.
  const isBilled = bills.some((bill) => !bill.isEstimate) ||
    (bills.length === 0 && !plan.shipmentsWithoutFreight.some(({ batchId }) => batchId === shipment.id))
  const advice = isBilled ? "Check it against the bill." : "Ask before the bill comes."
  const notes: string[] = []

  const categories = new Set(ours.flatMap((line) => decidesCategory(line.products).map((product) => product.category)))
  const isKnown = categories.size > 0 && !categories.has(null)
  const priced = plan.freightRates.filter((rate) => rate.forwarder === forwarder).map((rate) => rate.category)
  for (const word of isKnown ? new Set(receipts.flatMap((receipt) => receipt.boxes ?? []).flatMap((box) => box.categories)) : []) {
    const category = sameName(CATEGORY_WORDS.find(([pattern]) => pattern.test(word))?.[1] ?? word, priced)
    if (categories.has(category)) continue
    notes.push(priced.includes(category)
      ? `${forwarder} calls this ${word}, we count ${[...categories].join(" and ")}. ${advice}`
      : `${forwarder} calls this ${word}, which has no price here.`)
  }

  const [volume, measured] = [total(ours.map((line) => line.volumeM3)), total(receipts.map((receipt) => receipt.volume_m3))]
  const [boxes, counted] = [total(ours.map((line) => line.boxes)), total(receipts.map((receipt) => receipt.cartons))]
  // The nudge keeps exactly 5% from being over it.
  if (volume && measured && measured > volume * 1.05 + 1e-9) {
    notes.push(`${forwarder} measured ${cubic(measured)}, we count ${cubic(volume)}. ${advice}`)
  } else if (boxes && counted && counted !== boxes) {
    notes.push(`${forwarder} counted ${counted} ${counted === 1 ? "box" : "boxes"}, we count ${boxes}. ${advice}`)
  }
  return notes
}
