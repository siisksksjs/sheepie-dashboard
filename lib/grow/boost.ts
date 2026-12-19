/** The three single listings: CalmiCloud Earplug, LumiCloud Eye Mask, CerviCloud Pillow. Never the kits. */
export const SINGLE_LISTINGS: readonly number[] = [40426532493, 55952823103, 25697801158]
export const LISTING_NAMES: Readonly<Record<number, string>> = {
  40426532493: "CalmiCloud Earplug",
  55952823103: "LumiCloud Eye Mask",
  25697801158: "CerviCloud Pillow",
}

/** A boost lasts 4 hours, and a listing can be boosted again once it ends. */
export const BOOST_MS = 4 * 3_600_000
/** A cool-down that ends this soon is waited for, so boosts stay in step with the hourly run. */
export const WAIT_LIMIT_MS = 120_000
/** Shopee counts to the second: wait a little past the end. */
export const WAIT_MARGIN_MS = 5_000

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
