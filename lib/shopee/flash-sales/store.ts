import type { SupabaseClient } from "@supabase/supabase-js"

import { DEFAULT_FLASH, type FlashItem, type FlashSettings, type Slot } from "@/lib/grow/flash-sales"

const SETTINGS = "shopee_flash_settings"
const SESSIONS = "shopee_flash_sales"
const RUNS = "shopee_flash_runs"
/** Enough to tell three failures in a row apart from a good run. */
const RECENT_RUNS = 10

export type SessionState = "booking" | "booked" | "removed" | "failed"
export type SavedSession = {
  timeslotId: number
  flashSaleId: number | null
  start: Date
  end: Date
  state: SessionState
  items: FlashItem[]
  clicks: number | null
  reminders: number | null
  message: string | null
}
export type SessionChange = Partial<Omit<SavedSession, "timeslotId" | "start" | "end">>
export type RunStatus = "ok" | "failed" | "off"

export interface FlashStore {
  settings(): Promise<FlashSettings>
  saveSettings(settings: FlashSettings, who: string, now: Date): Promise<void>
  /** Sessions that end at or after `since`. */
  sessions(since: Date): Promise<SavedSession[]>
  /** Noted before Shopee is asked, so a lost answer can be found next hour. */
  noteBooking(slot: Slot, now: Date): Promise<void>
  update(timeslotId: number, change: SessionChange, now: Date): Promise<void>
  runStarted(now: Date): Promise<number>
  runFinished(id: number, status: RunStatus, message: string | null, now: Date): Promise<void>
  failedRunsInARow(): Promise<number>
}

type SessionRow = {
  timeslot_id: number | string
  flash_sale_id: number | string | null
  start_at: string
  end_at: string
  state: SessionState
  items: FlashItem[]
  clicks: number | null
  reminders: number | null
  message: string | null
}

function check(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`Flash sale store ${action} failed: ${error.message}`)
}

/** Needs the service client: signed-in users can only read these tables. */
export function createFlashStore(supabase: SupabaseClient): FlashStore {
  return {
    async settings() {
      const { data, error } = await supabase.from(SETTINGS).select("*").limit(1).maybeSingle()
      check("settings", error)
      if (!data) return { ...DEFAULT_FLASH, modelIds: [...DEFAULT_FLASH.modelIds] }
      return {
        enabled: Boolean(data.enabled),
        modelIds: (data.model_ids as (number | string)[]).map(Number),
        offAmount: Number(data.off_amount),
        stock: Number(data.stock),
      }
    },

    async saveSettings(settings, who, now) {
      const { error } = await supabase.from(SETTINGS).upsert(
        {
          id: true,
          enabled: settings.enabled,
          model_ids: settings.modelIds,
          off_amount: settings.offAmount,
          stock: settings.stock,
          updated_at: now.toISOString(),
          updated_by: who,
        },
        { onConflict: "id" }
      )
      check("saveSettings", error)
    },

    async sessions(since) {
      const { data, error } = await supabase.from(SESSIONS).select("*").gte("end_at", since.toISOString()).order("start_at")
      check("sessions", error)
      return ((data ?? []) as SessionRow[]).map((row) => ({
        timeslotId: Number(row.timeslot_id),
        flashSaleId: row.flash_sale_id === null ? null : Number(row.flash_sale_id),
        start: new Date(row.start_at),
        end: new Date(row.end_at),
        state: row.state,
        items: row.items,
        clicks: row.clicks,
        reminders: row.reminders,
        message: row.message,
      }))
    },

    async noteBooking(slot, now) {
      const { error } = await supabase.from(SESSIONS).upsert(
        {
          timeslot_id: slot.timeslotId,
          flash_sale_id: null,
          start_at: slot.start.toISOString(),
          end_at: slot.end.toISOString(),
          state: "booking",
          items: [],
          clicks: null,
          reminders: null,
          message: null,
          updated_at: now.toISOString(),
        },
        { onConflict: "timeslot_id" }
      )
      check("noteBooking", error)
    },

    async update(timeslotId, change, now) {
      const row: Record<string, unknown> = {}
      if (change.flashSaleId !== undefined) row.flash_sale_id = change.flashSaleId
      if (change.state !== undefined) row.state = change.state
      if (change.items !== undefined) row.items = change.items
      if (change.clicks !== undefined) row.clicks = change.clicks
      if (change.reminders !== undefined) row.reminders = change.reminders
      if (change.message !== undefined) row.message = change.message
      row.updated_at = now.toISOString()
      const { error } = await supabase.from(SESSIONS).update(row).eq("timeslot_id", timeslotId)
      check("update", error)
    },

    async runStarted(now) {
      const { data, error } = await supabase.from(RUNS).insert({ started_at: now.toISOString() }).select("id").single()
      check("runStarted", error)
      return Number((data as { id: number | string }).id)
    },

    async runFinished(id, status, message, now) {
      const { error } = await supabase.from(RUNS).update({ status, message, finished_at: now.toISOString() }).eq("id", id)
      check("runFinished", error)
    },

    async failedRunsInARow() {
      const { data, error } = await supabase.from(RUNS).select("status").not("status", "is", null).order("started_at", { ascending: false }).limit(RECENT_RUNS)
      check("failedRunsInARow", error)
      const statuses = ((data ?? []) as { status: RunStatus }[]).map((row) => row.status)
      const firstOther = statuses.findIndex((status) => status !== "failed")
      return firstOther === -1 ? statuses.length : firstOther
    },
  }
}
