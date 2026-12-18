import type { SupabaseClient } from "@supabase/supabase-js"

import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { BundleDraft } from "./bundles"
import { offerStatus, type OfferState, type OfferStatus } from "./extras"
import { must } from "./load"
import type { ReachCompared } from "./reach-query"

export type SavedBundle = Pick<BundleDraft, "id" | "name" | "tiers" | "maxSets"> & {
  items: { itemId: number; label: string }[]
  startAt: string
  endAt: string
  stoppedAt: string | null
  status: OfferStatus
  message: string | null
  log: { id: number; at: string; who: string; what: string }[]
}
/** `reach` is about orders with enough pieces for the first step. Null when that says nothing. */
export type BundleWithReach = SavedBundle & { reach: ReachCompared | null }

type Row = {
  id: string
  name: string
  items: SavedBundle["items"]
  tiers: SavedBundle["tiers"]
  max_sets: number
  start_at: string
  end_at: string
  state: OfferState
  message: string | null
  created_at: string
  stopped_at: string | null
}
type LogRow = { id: number; bundle_id: string | null; at: string; who: string; what: string }

/** Newest first. */
export async function loadSavedBundles(supabase: SupabaseClient, now: Date): Promise<SavedBundle[]> {
  const [rows, logRows] = await Promise.all([
    supabase
      .from("shopee_bundles")
      .select("id, name, items, tiers, max_sets, start_at, end_at, state, message, created_at, stopped_at")
      .order("created_at", { ascending: false })
      .then((result) => must(result) as Row[]),
    fetchAllRows<LogRow>(() =>
      supabase.from("shopee_extras_log").select("id, bundle_id, at, who, what").not("bundle_id", "is", null).order("id")
    ).then(must),
  ])
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    items: row.items,
    tiers: row.tiers,
    maxSets: row.max_sets,
    startAt: row.start_at,
    endAt: row.end_at,
    stoppedAt: row.stopped_at,
    status: offerStatus({ state: row.state, startAt: row.start_at, endAt: row.end_at, createdAt: row.created_at }, now),
    message: row.message,
    log: logRows.filter((entry) => entry.bundle_id === row.id).map(({ id, at, who, what }) => ({ id: Number(id), at, who, what })),
  }))
}
