import { SINGLE_LISTINGS } from "@/lib/grow/boost"
import type { ServiceResult } from "../extras/service"
import type { BoostStore } from "./store"

const ON = "Auto boost is on. The next hourly run, at 5 past the hour, boosts the listings."
const OFF = "Auto boost is off. Listings boosted now stay boosted until their 4 hours end."
const INVALID = "Choose at least one of the single listings."

function parse(input: unknown): { enabled: boolean; itemIds: number[] } | null {
  const { enabled, itemIds } = (input ?? {}) as { enabled?: unknown; itemIds?: unknown }
  if (typeof enabled !== "boolean" || !Array.isArray(itemIds)) return null
  if (!itemIds.every((id) => SINGLE_LISTINGS.includes(id as number))) return null
  if (new Set(itemIds).size !== itemIds.length) return null
  if (enabled && itemIds.length === 0) return null
  return { enabled, itemIds: itemIds as number[] }
}

/** Saves the switch. A boost cannot be taken back on Shopee, so switching off only stops the next ones. */
export async function switchBoost(input: unknown, who: string, deps: { store: BoostStore; now: () => Date }): Promise<ServiceResult> {
  const choice = parse(input)
  if (!choice) return { success: false, error: INVALID }
  if (!choice.enabled) {
    const { itemIds } = await deps.store.settings()
    await deps.store.saveSettings({ enabled: false, itemIds }, who, deps.now())
    return { success: true, message: OFF }
  }
  await deps.store.saveSettings(choice, who, deps.now())
  return { success: true, message: ON }
}
