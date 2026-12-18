import type { SupabaseClient } from "@supabase/supabase-js"

import { createFlashStore, type SavedSession } from "@/lib/shopee/flash-sales/store"
import { SINGLE_OPTIONS, type FlashSettings } from "./flash-sales"
import { must } from "./load"
import type { OfferModel } from "./offers"

const RESULTS_MS = 14 * 86_400_000

export type FlashOption = { modelId: number; label: string; price: number | null; chosen: boolean }
export type FlashSlot = Omit<SavedSession, "start" | "end"> & { start: string; end: string; running: boolean }
export type FlashSales = {
  settings: FlashSettings
  options: FlashOption[]
  /** Running and coming slots the dashboard booked or tried to. */
  upcoming: FlashSlot[]
  /** Slots that ended in the last 14 days. */
  results: { slots: number; clicks: number; reminders: number; sold: number }
  lastRun: { status: string; at: string; message: string | null } | null
  failedInARow: number
}

/** Only reads, so the signed-in user's client is enough. */
export async function loadFlashSales(supabase: SupabaseClient, now: Date, models: OfferModel[]): Promise<FlashSales> {
  const store = createFlashStore(supabase)
  const since = new Date(now.getTime() - RESULTS_MS)
  const [settings, sessions, failedInARow, runs] = await Promise.all([
    store.settings(),
    store.sessions(since),
    store.failedRunsInARow(),
    supabase
      .from("shopee_flash_runs")
      .select("status, finished_at, message")
      .not("status", "is", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .then((result) => must(result) as { status: string; finished_at: string; message: string | null }[]),
  ])

  const ended = sessions.filter((s) => s.end <= now && s.state === "booked")
  return {
    settings,
    options: SINGLE_OPTIONS.map((modelId) => {
      const model = models.find((m) => m.modelId === modelId)
      return { modelId, label: model?.name ?? `Option ${modelId}`, price: model?.price ?? null, chosen: settings.modelIds.includes(modelId) }
    }),
    upcoming: sessions
      .filter((s) => s.end > now && s.state !== "removed")
      .map(({ start, end, ...rest }) => ({ ...rest, start: start.toISOString(), end: end.toISOString(), running: start <= now })),
    results: {
      slots: ended.length,
      clicks: ended.reduce((sum, s) => sum + (s.clicks ?? 0), 0),
      reminders: ended.reduce((sum, s) => sum + (s.reminders ?? 0), 0),
      sold: ended.reduce((sum, s) => sum + s.items.filter((item) => item.left === 0).length, 0),
    },
    lastRun: runs[0] ? { status: runs[0].status, at: runs[0].finished_at, message: runs[0].message } : null,
    failedInARow,
  }
}
