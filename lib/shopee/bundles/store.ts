import type { SupabaseClient } from "@supabase/supabase-js"

import type { BundleChange, BundleStore, StoredBundle } from "./service"

const DUPLICATE = "23505"
const BUNDLES = "shopee_bundles"

type Row = {
  id: string
  name: string
  items: StoredBundle["items"]
  tiers: StoredBundle["tiers"]
  max_sets: number
  start_at: string
  end_at: string
  created_at: string
  state: StoredBundle["state"]
  bundle_id: number | string | null
  message: string | null
  stopped_at: string | null
}

function check(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`Bundle store ${action} failed: ${error.message}`)
}

/** Needs the service client: signed-in users can only read this table. */
export function createBundleStore(supabase: SupabaseClient): BundleStore {
  return {
    async add(bundle) {
      const row: Row = {
        id: bundle.id,
        name: bundle.name,
        items: bundle.items,
        tiers: bundle.tiers,
        max_sets: bundle.maxSets,
        start_at: bundle.startAt,
        end_at: bundle.endAt,
        created_at: bundle.createdAt,
        state: bundle.state,
        bundle_id: bundle.bundleId,
        message: bundle.message,
        stopped_at: bundle.stoppedAt,
      }
      const { error } = await supabase.from(BUNDLES).insert(row)
      if (error?.code === DUPLICATE) return false
      check("add", error)
      return true
    },

    async get(id) {
      const { data, error } = await supabase.from(BUNDLES).select("*").eq("id", id).maybeSingle<Row>()
      check("get", error)
      if (!data) return null
      return {
        id: data.id,
        name: data.name,
        items: data.items,
        tiers: data.tiers,
        maxSets: data.max_sets,
        startAt: data.start_at,
        endAt: data.end_at,
        createdAt: data.created_at,
        state: data.state,
        bundleId: data.bundle_id === null ? null : Number(data.bundle_id),
        message: data.message,
        stoppedAt: data.stopped_at,
      }
    },

    async update(id, change: BundleChange) {
      const row: Partial<Row> = {}
      if (change.state !== undefined) row.state = change.state
      if (change.bundleId !== undefined) row.bundle_id = change.bundleId
      if (change.message !== undefined) row.message = change.message
      if (change.stoppedAt !== undefined) row.stopped_at = change.stoppedAt
      const { error } = await supabase.from(BUNDLES).update(row).eq("id", id)
      check("update", error)
    },

    async bundleIds() {
      const { data, error } = await supabase.from(BUNDLES).select("bundle_id").not("bundle_id", "is", null)
      check("bundleIds", error)
      return (data ?? []).map((row) => Number(row.bundle_id))
    },

    async log(id, who, what) {
      const { error } = await supabase.from("shopee_extras_log").insert({ bundle_id: id, who, what })
      check("log", error)
    },
  }
}
