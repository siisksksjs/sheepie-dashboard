import type { SupabaseClient } from "@supabase/supabase-js"

import { must } from "./load"

export type GrowSettings = {
  /** What Shopee may keep from an order, as a share of its price. */
  feeRate: number
  /** Rupiah for each order. */
  packagingCost: number
}

/** The middle order pays about 23%; 28% covers about 95% of them. */
export const DEFAULT_SETTINGS: GrowSettings = { feeRate: 0.28, packagingCost: 0 }
export const FEE_PERCENT = { min: 10, max: 50 }
export const PACKAGING_MAX = 100_000

export async function loadSettings(supabase: SupabaseClient): Promise<GrowSettings> {
  const rows = must(await supabase.from("grow_settings").select("fee_percent, packaging_cost").limit(1)) as {
    fee_percent: number
    packaging_cost: number
  }[]
  if (!rows[0]) return DEFAULT_SETTINGS
  return { feeRate: Number(rows[0].fee_percent) / 100, packagingCost: Number(rows[0].packaging_cost) }
}

/** Null when a value cannot be right. */
export function parseSettings(input: unknown): GrowSettings | null {
  const { feePercent, packagingCost } = (input ?? {}) as { feePercent?: unknown; packagingCost?: unknown }
  if (typeof feePercent !== "number" || !(feePercent >= FEE_PERCENT.min && feePercent <= FEE_PERCENT.max)) return null
  if (!Number.isInteger(packagingCost) || (packagingCost as number) < 0 || (packagingCost as number) > PACKAGING_MAX) return null
  return { feeRate: Math.round(feePercent * 10) / 1000, packagingCost: packagingCost as number }
}
