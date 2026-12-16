import type { SupabaseClient } from "@supabase/supabase-js"

import type { ExtrasStore, OfferChange, StoredOffer } from "./service"

const DUPLICATE = "23505"
const OFFERS = "shopee_extras_offers"

type Row = {
  id: string
  name: string
  main_items: StoredOffer["mainItems"]
  extras: StoredOffer["extras"]
  per_order: number
  min_spend: number | string | null
  start_at: string
  end_at: string
  created_at: string
  state: StoredOffer["state"]
  deal_id: number | string | null
  message: string | null
  stopped_at: string | null
}

function check(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`Extras store ${action} failed: ${error.message}`)
}

/** Needs the service client: signed-in users can only read these tables. */
export function createExtrasStore(supabase: SupabaseClient): ExtrasStore {
  return {
    async add(offer) {
      const row: Row = {
        id: offer.id,
        name: offer.name,
        main_items: offer.mainItems,
        extras: offer.extras,
        per_order: offer.perOrder,
        min_spend: offer.minSpend,
        start_at: offer.startAt,
        end_at: offer.endAt,
        created_at: offer.createdAt,
        state: offer.state,
        deal_id: offer.dealId,
        message: offer.message,
        stopped_at: offer.stoppedAt,
      }
      const { error } = await supabase.from(OFFERS).insert(row)
      if (error?.code === DUPLICATE) return false
      check("add", error)
      return true
    },

    async get(id) {
      const { data, error } = await supabase.from(OFFERS).select("*").eq("id", id).maybeSingle<Row>()
      check("get", error)
      if (!data) return null
      return {
        id: data.id,
        name: data.name,
        mainItems: data.main_items,
        extras: data.extras,
        perOrder: data.per_order,
        minSpend: data.min_spend === null ? null : Number(data.min_spend),
        startAt: data.start_at,
        endAt: data.end_at,
        createdAt: data.created_at,
        state: data.state,
        dealId: data.deal_id === null ? null : Number(data.deal_id),
        message: data.message,
        stoppedAt: data.stopped_at,
      }
    },

    async update(id, change: OfferChange) {
      const row: Partial<Row> = {}
      if (change.state !== undefined) row.state = change.state
      if (change.dealId !== undefined) row.deal_id = change.dealId
      if (change.message !== undefined) row.message = change.message
      if (change.stoppedAt !== undefined) row.stopped_at = change.stoppedAt
      const { error } = await supabase.from(OFFERS).update(row).eq("id", id)
      check("update", error)
    },

    async dealIds() {
      const { data, error } = await supabase.from(OFFERS).select("deal_id").not("deal_id", "is", null)
      check("dealIds", error)
      return (data ?? []).map((row) => Number(row.deal_id))
    },

    async log(offerId, who, what) {
      const { error } = await supabase.from("shopee_extras_log").insert({ offer_id: offerId, who, what })
      check("log", error)
    },

    async saveSettings({ feeRate, packagingCost }) {
      const { error } = await supabase
        .from("grow_settings")
        .update({ fee_percent: Math.round(feeRate * 1000) / 10, packaging_cost: packagingCost, updated_at: new Date().toISOString() })
        .eq("id", true)
      check("saveSettings", error)
    },
  }
}
