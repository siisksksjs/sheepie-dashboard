/** The three single listings: CalmiCloud Earplug, LumiCloud Eye Mask, CerviCloud Pillow. Never the kits. */
export const SINGLE_LISTINGS: readonly number[] = [40426532493, 55952823103, 25697801158]
export const LISTING_NAMES: Readonly<Record<number, string>> = {
  40426532493: "CalmiCloud Earplug",
  55952823103: "LumiCloud Eye Mask",
  25697801158: "CerviCloud Pillow",
}

/** A boost lasts 4 hours, and a listing can be boosted again once it ends. */
export const BOOST_MS = 4 * 3_600_000
/**
 * A cool-down that ends this soon is waited for, so boosts stay in step with the hourly run.
 * Each boost lands a moment after the last one ended, so the boost time creeps later; with a
 * 4-minute window that takes weeks before a boost slips to the next hour (and then starts over).
 */
export const WAIT_LIMIT_MS = 240_000
/** Shopee counts to the second: wait just past the end. */
export const WAIT_MARGIN_MS = 1_000

export type BoostSettings = { enabled: boolean; itemIds: number[] }
export const DEFAULT_BOOST: BoostSettings = { enabled: false, itemIds: [...SINGLE_LISTINGS] }

/** A listing boosted now, and the seconds until it can be boosted again. */
export type Boosted = { itemId: number; coolDownSeconds: number }

/** Which chosen listings to boost this run, and how long to wait first. */
export function planBoost(chosen: number[], boosted: Boosted[]): { now: number[]; waitMs: number } {
  const now: number[] = []
  let waitMs = 0
  for (const itemId of chosen) {
    if (!SINGLE_LISTINGS.includes(itemId)) continue
    const current = boosted.find((entry) => entry.itemId === itemId)
    const left = current ? Math.max(0, current.coolDownSeconds) * 1000 : 0
    if (left > WAIT_LIMIT_MS) continue
    now.push(itemId)
    if (left > 0) waitMs = Math.max(waitMs, left + WAIT_MARGIN_MS)
  }
  return { now, waitMs }
}

type RunLike = { status: "ok" | "failed" | "off"; boosted: number[]; refused: { itemId: number; reason: string }[] }

/**
 * How many runs in a row (newest first) Shopee refused this listing, and its latest reason.
 * A finished run that neither boosted nor refused it found it still boosted, so the streak ends
 * there; so does a run while switched off. Runs that broke before boosting are looked past.
 */
export function refusalStreak(runs: RunLike[], itemId: number): { count: number; reason: string | null } {
  let count = 0
  let reason: string | null = null
  for (const run of runs) {
    if (run.status === "off" || run.boosted.includes(itemId)) break
    const refusal = run.refused.find((entry) => entry.itemId === itemId)
    if (refusal) {
      count += 1
      reason ??= refusal.reason
    } else if (run.status === "ok") break
  }
  return { count, reason }
}
