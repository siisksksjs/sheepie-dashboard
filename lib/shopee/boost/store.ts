import type { SupabaseClient } from "@supabase/supabase-js"

import { DEFAULT_BOOST, type BoostSettings } from "@/lib/grow/boost"

const SETTINGS = "shopee_boost_settings"
const RUNS = "shopee_boost_runs"
/** Two days of hourly runs: enough for the last boost of each listing and failures in a row. */
const RECENT_RUNS = 48

export type BoostRunStatus = "ok" | "failed" | "off"
export type Refusal = { itemId: number; reason: string }
export type BoostOutcome = { status: BoostRunStatus; boosted: number[]; refused: Refusal[]; message: string | null }
export type BoostRun = BoostOutcome & { at: string }

export interface BoostStore {
  settings(): Promise<BoostSettings>
  saveSettings(settings: BoostSettings, who: string, now: Date): Promise<void>
  runStarted(now: Date): Promise<number>
  runFinished(id: number, outcome: BoostOutcome, now: Date): Promise<void>
  /** Finished runs, newest first. */
  recentRuns(): Promise<BoostRun[]>
  failedRunsInARow(): Promise<number>
}

type RunRow = { status: BoostRunStatus; finished_at: string; boosted: (number | string)[] | null; refused: Refusal[] | null; message: string | null }

function check(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`Boost store ${action} failed: ${error.message}`)
}

/** Writes need the service client: signed-in users can only read these tables. */
export function createBoostStore(supabase: SupabaseClient): BoostStore {
  async function recentRuns(): Promise<BoostRun[]> {
    const { data, error } = await supabase
      .from(RUNS)
      .select("status, finished_at, boosted, refused, message")
      .not("status", "is", null)
      .order("started_at", { ascending: false })
      .limit(RECENT_RUNS)
    check("recentRuns", error)
    return ((data ?? []) as RunRow[]).map((row) => ({
      status: row.status,
      at: row.finished_at,
      boosted: (row.boosted ?? []).map(Number),
      refused: (row.refused ?? []).map((refusal) => ({ itemId: Number(refusal.itemId), reason: String(refusal.reason) })),
      message: row.message,
    }))
  }

  return {
    async settings() {
      const { data, error } = await supabase.from(SETTINGS).select("*").limit(1).maybeSingle()
      check("settings", error)
      if (!data) return { ...DEFAULT_BOOST, itemIds: [...DEFAULT_BOOST.itemIds] }
      return { enabled: Boolean(data.enabled), itemIds: (data.item_ids as (number | string)[]).map(Number) }
    },

    async saveSettings(settings, who, now) {
      const { error } = await supabase
        .from(SETTINGS)
        .upsert(
          { id: true, enabled: settings.enabled, item_ids: settings.itemIds, updated_at: now.toISOString(), updated_by: who },
          { onConflict: "id" }
        )
      check("saveSettings", error)
    },

    async runStarted(now) {
      const { data, error } = await supabase.from(RUNS).insert({ started_at: now.toISOString() }).select("id").single()
      check("runStarted", error)
      return Number((data as { id: number | string }).id)
    },

    async runFinished(id, outcome, now) {
      const { error } = await supabase
        .from(RUNS)
        .update({ ...outcome, finished_at: now.toISOString() })
        .eq("id", id)
      check("runFinished", error)
    },

    recentRuns,

    async failedRunsInARow() {
      const statuses = (await recentRuns()).map((run) => run.status)
      const firstOther = statuses.findIndex((status) => status !== "failed")
      return firstOther === -1 ? statuses.length : firstOther
    },
  }
}
