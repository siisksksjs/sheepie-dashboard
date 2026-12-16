import type { SupabaseClient } from "@supabase/supabase-js"
import { expect, it } from "vitest"

import type { StoredOffer } from "./service"
import { createExtrasStore } from "./store"

const offer: StoredOffer = {
  id: "o1", name: "Pillow + mask", mainItems: [{ itemId: 10, label: "Pillow" }], extras: [], perOrder: 1, minSpend: 800_000,
  startAt: "2026-12-16T08:05:00.000Z", endAt: "2026-12-30T16:59:00.000Z", createdAt: "2026-12-16T07:00:00.000Z",
  state: "sending", dealId: null, message: null, stoppedAt: null,
}
const row = {
  id: "o1", name: "Pillow + mask", main_items: offer.mainItems, extras: [], per_order: 1, min_spend: 800_000, start_at: offer.startAt, end_at: offer.endAt,
  created_at: offer.createdAt, state: "sending", deal_id: null, message: null, stopped_at: null,
}

function setup(error: { code: string; message: string } | null = null, stored: Record<string, unknown> = {}) {
  const sent: unknown[] = []
  const write = (kind: string) => (table: string) => (values: unknown) => {
    sent.push([kind, table, values])
    return Object.assign(Promise.resolve({ error }), { eq: async (column: string, value: unknown) => (sent.push([column, value]), { error }) })
  }
  const supabase = {
    from: (table: string) => ({
      insert: write("insert")(table), update: write("update")(table),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...row, deal_id: "77", ...stored }, error }) }) }),
    }),
  }
  return { sent, store: createExtrasStore(supabase as unknown as SupabaseClient) }
}

it("adds an offer once", async () => {
  const { sent, store } = setup()
  expect(await store.add(offer)).toBe(true)
  expect(sent).toEqual([["insert", "shopee_extras_offers", row]])
  expect(await setup({ code: "23505", message: "duplicate key" }).store.add(offer)).toBe(false)
  await expect(setup({ code: "08006", message: "down" }).store.add(offer)).rejects.toThrow("down")
})

it("reads an offer back as it was saved", async () => {
  expect(await setup().store.get("o1")).toEqual({ ...offer, dealId: 77 })
  expect((await setup(null, { min_spend: null }).store.get("o1"))!.minSpend).toBeNull()
  expect((await setup(null, { min_spend: "800000" }).store.get("o1"))!.minSpend).toBe(800_000)
})

it("knows which deals belong to saved offers", async () => {
  const supabase = { from: () => ({ select: () => ({ not: async () => ({ data: [{ deal_id: "77" }, { deal_id: 78 }], error: null }) }) }) }
  expect(await createExtrasStore(supabase as unknown as SupabaseClient).dealIds()).toEqual([77, 78])
})

it("changes only what is given", async () => {
  const { sent, store } = setup()
  await store.update("o1", { dealId: 77 })
  await store.update("o1", { state: "failed", dealId: null, message: "no" })
  expect(sent).toEqual([
    ["update", "shopee_extras_offers", { deal_id: 77 }], ["id", "o1"],
    ["update", "shopee_extras_offers", { state: "failed", deal_id: null, message: "no" }], ["id", "o1"],
  ])
  await expect(setup({ code: "x", message: "down" }).store.update("o1", {})).rejects.toThrow("down")
})

it("saves the fee as a percentage", async () => {
  const { sent, store } = setup()
  await store.saveSettings({ feeRate: 0.245, packagingCost: 3_500 })
  expect(sent).toEqual([["update", "grow_settings", { fee_percent: 24.5, packaging_cost: 3_500, updated_at: expect.any(String) }], ["id", true]])
})
