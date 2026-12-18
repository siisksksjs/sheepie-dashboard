import { explain, isRefusal } from "../problems"
import type { FlashClient } from "./client"
import type { FlashStore, SavedSession } from "./store"

export const SWITCHED_OFF = "Switched off."

/** The dashboard's own sessions still on Shopee. Seller Centre sessions are never saved, so never here. */
export function stillOn(rows: SavedSession[], now: Date): SavedSession[] {
  return rows.filter((row) => row.flashSaleId !== null && row.state !== "removed" && row.end > now)
}

/**
 * Takes the dashboard's own sessions off Shopee: an upcoming one is deleted,
 * a running one is switched off. Returns Shopee's reason for each it kept.
 */
export async function takeOff(rows: SavedSession[], flash: FlashClient, store: FlashStore, now: Date): Promise<string[]> {
  const kept: string[] = []
  for (const row of stillOn(rows, now)) {
    const flashSaleId = row.flashSaleId as number
    try {
      if (row.start <= now) await flash.switchOff(flashSaleId)
      else await flash.remove(flashSaleId)
      await store.update(row.timeslotId, { state: "removed", message: SWITCHED_OFF }, now)
    } catch (error) {
      if (!isRefusal(error)) throw error
      kept.push(explain(error, "flash sale"))
    }
  }
  return kept
}
