import type { SupabaseClient } from "@supabase/supabase-js"

import { createBoostStore, type BoostRun } from "@/lib/shopee/boost/store"
import { BOOST_MS, LISTING_NAMES, refusalStreak, SINGLE_LISTINGS, type BoostSettings } from "./boost"

export type BoostListing = {
  itemId: number
  name: string
  chosen: boolean
  lastBoosted: string | null
  /** When its boost ends and the next run can boost it again. Null while it is not chosen or switched off. */
  nextBoost: string | null
  /** Shopee's latest reason, while it keeps refusing this chosen listing. */
  refusal: string | null
  /** How many runs in a row Shopee refused it. */
  refusedInARow: number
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
      const lastBoosted = runs.find((run) => run.boosted.includes(itemId))?.at ?? null
      const streak = settings.enabled && chosen ? refusalStreak(runs, itemId) : { count: 0, reason: null }
      return {
        itemId,
        name: LISTING_NAMES[itemId] ?? `Listing ${itemId}`,
        chosen,
        lastBoosted,
        nextBoost: settings.enabled && chosen && lastBoosted ? new Date(Date.parse(lastBoosted) + BOOST_MS).toISOString() : null,
        refusal: streak.reason,
        refusedInARow: streak.count,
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
