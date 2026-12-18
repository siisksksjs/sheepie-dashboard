import { SINGLE_OPTIONS } from "@/lib/grow/flash-sales"
import type { ServiceResult } from "../extras/service"
import { explain, isRefusal } from "../problems"
import type { FlashDeps } from "./run"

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

  const booked = (await store.sessions(now)).filter(
    (row) => row.flashSaleId !== null && (row.state === "booked" || row.state === "booking") && row.end > now
  )
  if (booked.length === 0) return { success: true, message: OFF }
  const shop = await deps.connect()
  if (!shop) return { success: false, error: OFF_NOT_CONNECTED }

  const kept: string[] = []
  for (const row of booked) {
    const flashSaleId = row.flashSaleId as number
    try {
      if (row.start <= now) await shop.flash.switchOff(flashSaleId)
      else await shop.flash.remove(flashSaleId)
      await store.update(row.timeslotId, { state: "removed", message: "Switched off." }, now)
    } catch (error) {
      if (!isRefusal(error)) throw error
      kept.push(explain(error, "flash sale"))
    }
  }
  if (kept.length === 0) return { success: true, message: OFF }
  return {
    success: false,
    error: `Daily flash sales are off, but Shopee kept ${kept.length} booked ${kept.length === 1 ? "slot" : "slots"}. ${kept[0]}`,
  }
}
