import type { SupabaseClient } from "@supabase/supabase-js"

import { createBoostStore, type BoostRun } from "@/lib/shopee/boost/store"
import { BOOST_MS, LISTING_NAMES, SINGLE_LISTINGS, type BoostSettings } from "./boost"

export type BoostListing = {
  itemId: number
  name: string
  chosen: boolean
  lastBoosted: string | null
  /** When its boost ends and the next run can boost it again. Null while it is not chosen or switched off. */
  nextBoost: string | null
  /** Shopee's reason, when it refused the listing after its last boost. */
  refusal: string | null
}
export type AutoBoost = {
  settings: BoostSettings
  listings: BoostListing[]
  lastRun: { status: string; at: string; message: string | null } | null
  failedInARow: number
}

/** What Grow shows, from the settings and the recent runs (newest first). */
export function boostView(settings: BoostSettings, runs: BoostRun[], failedInARow: number): AutoBoost {
  return {
    settings,
    listings: SINGLE_LISTINGS.map((itemId) => {
      const chosen = settings.itemIds.includes(itemId)
      const lastIndex = runs.findIndex((run) => run.boosted.includes(itemId))
      const lastBoosted = lastIndex === -1 ? null : runs[lastIndex].at
      const since = lastIndex === -1 ? runs : runs.slice(0, lastIndex)
      const refusal = since.flatMap((run) => run.refused).find((refused) => refused.itemId === itemId)?.reason ?? null
      return {
        itemId,
        name: LISTING_NAMES[itemId] ?? `Listing ${itemId}`,
        chosen,
        lastBoosted,
        nextBoost: settings.enabled && chosen && lastBoosted ? new Date(Date.parse(lastBoosted) + BOOST_MS).toISOString() : null,
        refusal,
      }
    }),
    lastRun: runs[0] ? { status: runs[0].status, at: runs[0].at, message: runs[0].message } : null,
    failedInARow,
  }
}

/** Only reads, so the signed-in user's client is enough. */
export async function loadAutoBoost(supabase: SupabaseClient): Promise<AutoBoost> {
  const store = createBoostStore(supabase)
  const [settings, runs] = await Promise.all([store.settings(), store.recentRuns()])
  const firstOther = runs.findIndex((run) => run.status !== "failed")
  return boostView(settings, runs, firstOther === -1 ? runs.length : firstOther)
}
