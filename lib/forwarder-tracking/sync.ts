import type { SupabaseClient } from "@supabase/supabase-js"

import { addDays, jakartaDate } from "@/lib/grow/dates"
import { must } from "@/lib/grow/load"
import { receivedProblem, type ShipmentDates } from "@/lib/restock/shipping-legs"
import { placeOf } from "@/lib/restock/tracking"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { RestockTrackingRow } from "@/lib/types/database.types"

import type { readTracking } from "./client"

/** The first order date that is still followed. */
export const followedSince = (today: string) => addDays(today, -180)
const RECEIPT_MS = 15_000
/** For all of them: the server stops the whole run after 60 seconds. */
const TOTAL_MS = 50_000
/** Less than this is no time to read one. */
const MIN_MS = 1_000

type Shipment = ShipmentDates & { id: string }

const logged = (what: string, problem: unknown) =>
  console.error(`Forwarder tracking: ${what}: ${problem instanceof Error ? problem.message : problem}`)

/** How the API, and Postgres itself, say that a table is not there. */
const NO_TABLE = ["PGRST205", "42P01"]

const fetchReceipts = (db: SupabaseClient) =>
  fetchAllRows<RestockTrackingRow>(() => db.from("restock_tracking").select("*").order("receipt"))

export const loadReceipts = async (db: SupabaseClient): Promise<RestockTrackingRow[]> => must(await fetchReceipts(db))

/** For the page. Undefined while the database does not have the table yet: then no tracking is missing. */
export async function loadTracking(db: SupabaseClient): Promise<RestockTrackingRow[] | undefined> {
  const result = await fetchReceipts(db)
  return NO_TABLE.includes(result.error?.code ?? "") ? undefined : must(result)
}

async function loadFollowed(db: SupabaseClient, batchIds: string[], today: string): Promise<Shipment[]> {
  return must(
    await db
      .from("inventory_purchase_batches")
      .select("id, order_date, arrival_date, restock_status, shipping_mode, forwarder_received_date, china_filled_on")
      .in("id", batchIds)
      .eq("restock_status", "in_transit")
      .gte("order_date", followedSince(today)),
  ) as Shipment[]
}

type Filters<Q> = { is(column: string, value: null): Q; eq(column: string, value: string): Q }
/** Only while the column still has the value that was read. */
const still = <Q extends Filters<Q>>(query: Q, column: string, value: string | null): Q =>
  value === null ? query.is(column, null) : query.eq(column, value)

/**
 * The day at the China warehouse: the last one, once every receipt has one. A day that was filled in here is corrected,
 * or emptied while a receipt has none. One he typed stays, also when he types it meanwhile.
 */
async function fillChinaDate(db: SupabaseClient, shipment: Shipment, receipts: RestockTrackingRow[], today: string) {
  const { chinaOn } = placeOf(receipts)
  const [stored, filled] = [shipment.forwarder_received_date ?? null, shipment.china_filled_on ?? null]
  if (receipts.length === 0 || chinaOn === stored || (stored !== null && stored !== filled)) return
  if (chinaOn !== null && receivedProblem(chinaOn, shipment, today) !== null) return
  const change = db
    .from("inventory_purchase_batches")
    .update({ forwarder_received_date: chinaOn, china_filled_on: chinaOn })
    .eq("id", shipment.id)
    .eq("restock_status", "in_transit")
  must(await still(still(change, "forwarder_received_date", stored), "china_filled_on", filled).select("id"))
}

/**
 * Reads the receipts of the shipments on their way, one after the other, or those of one shipment. It writes only to the
 * tracking and to the China warehouse date, unless he typed that. `failed` counts those not read for lack of time too:
 * they are the first the next time, because the order goes by when each was last asked for.
 */
export async function syncTracking(
  deps: { db: SupabaseClient; read: typeof readTracking; now: () => Date }, batchId?: string,
): Promise<{ read: number; failed: number }> {
  const { db, read, now } = deps
  const start = now()
  const today = jakartaDate(start)
  const receipts = (await loadReceipts(db)).filter((receipt) => batchId === undefined || receipt.batch_id === batchId)
  if (receipts.length === 0) return { read: 0, failed: 0 }
  const shipments = await loadFollowed(db, [...new Set(receipts.map((receipt) => receipt.batch_id))], today)
  const queue = receipts
    .flatMap((row) => {
      const shipment = shipments.find(({ id }) => id === row.batch_id)
      return shipment ? [{ row, from: shipment.order_date }] : []
    })
    .sort((a, b) => Date.parse(a.row.asked_at) - Date.parse(b.row.asked_at))

  let good = 0
  const wellRead = new Set<string>()
  for (const { row: { receipt, batch_id, checked_at }, from } of queue) {
    const left = TOTAL_MS - (now().getTime() - start.getTime())
    if (left < MIN_MS) {
      logged("stopped", "no time left for every receipt")
      break
    }
    try {
      const { found, problem } = await read(receipt, { from, to: today }, Math.min(RECEIPT_MS, left))
      if (problem) logged(receipt, problem)
      const asked_at = now().toISOString()
      const change = found ? { ...found, checked_at: asked_at, problem, asked_at } : { problem, asked_at }
      // By shipment too: the number may have been moved to another one meanwhile.
      const update = db.from("restock_tracking").update(change).eq("receipt", receipt).eq("batch_id", batch_id)
      // A failure does not go over a good reading that came meanwhile.
      const saved = must(await (found ? update : still(update, "checked_at", checked_at)).select("receipt")) as unknown[]
      if (found) good += 1
      if (found && saved.length > 0) wellRead.add(batch_id)
    } catch (problem) {
      logged(receipt, problem)
    }
  }

  const known = await loadReceipts(db)
  for (const shipment of shipments.filter(({ id }) => wellRead.has(id))) {
    try {
      await fillChinaDate(db, shipment, known.filter((receipt) => receipt.batch_id === shipment.id), today)
    } catch (problem) {
      logged(`the China warehouse date of shipment ${shipment.id}`, problem)
    }
  }
  return { read: good, failed: queue.length - good }
}
