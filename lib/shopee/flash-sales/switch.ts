import { SINGLE_OPTIONS } from "@/lib/grow/flash-sales"
import type { ServiceResult } from "../extras/service"
import type { FlashDeps } from "./run"
import { stillOn, takeOff } from "./take-off"

const ON = "Daily flash sales are on. The next hourly run books the slots of the next 36 hours."
const OFF = "Daily flash sales are off. Booked slots were taken off Shopee."
const OFF_NOT_CONNECTED =
  "Daily flash sales are off, but the booked slots are still on Shopee. The connection to Shopee is being renewed. Switch off again in 15 minutes."

function parse(input: unknown): { enabled: boolean; modelIds: number[] } | null {
  const { enabled, modelIds } = (input ?? {}) as { enabled?: unknown; modelIds?: unknown }
  if (typeof enabled !== "boolean" || !Array.isArray(modelIds)) return null
  if (!modelIds.every((id) => SINGLE_OPTIONS.includes(id as number))) return null
  if (new Set(modelIds).size !== modelIds.length) return null
  if (enabled && modelIds.length === 0) return null
  return { enabled, modelIds: modelIds as number[] }
}

/**
 * Saves the switch first. Switching off then takes the dashboard's own sessions
 * off Shopee: upcoming ones are deleted, a running one is switched off.
 * Sessions made in Seller Centre are never saved here, so never touched.
 */
export async function switchFlashSales(input: unknown, who: string, deps: FlashDeps): Promise<ServiceResult> {
  const choice = parse(input)
  if (!choice) return { success: false, error: "Choose at least one of the single products." }
  const { store } = deps
  const now = deps.now()
  const settings = await store.settings()
  await store.saveSettings({ ...settings, ...choice }, who, now)
  if (choice.enabled) return { success: true, message: ON }

  const rows = await store.sessions(now)
  if (stillOn(rows, now).length === 0) return { success: true, message: OFF }
  const shop = await deps.connect()
  if (!shop) return { success: false, error: OFF_NOT_CONNECTED }

  const kept = await takeOff(rows, shop.flash, store, now)
  if (kept.length === 0) return { success: true, message: OFF }
  return {
    success: false,
    error: `Daily flash sales are off, but Shopee kept ${kept.length} booked ${kept.length === 1 ? "slot" : "slots"}. ${kept[0]}`,
  }
}
