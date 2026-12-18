import type { SupabaseClient } from "@supabase/supabase-js"
import { expect, it } from "vitest"

import type { StoredBundle } from "./service"
import { createBundleStore } from "./store"

const bundle: StoredBundle = {
  id: "b1", name: "Buy more", items: [{ itemId: 20, label: "Mask" }], tiers: [{ pieces: 2, percent: 5 }], maxSets: 10,
  startAt: "2026-12-17T03:10:00.000Z", endAt: "2026-12-31T16:59:00.000Z", createdAt: "2026-12-17T03:00:00.000Z",
  state: "sending", bundleId: null, message: null, stoppedAt: null,
}
const row = {
  id: "b1", name: "Buy more", items: bundle.items, tiers: bundle.tiers, max_sets: 10,
  start_at: bundle.startAt, end_at: bundle.endAt, created_at: bundle.createdAt, state: "sending", bundle_id: null, message: null, stopped_at: null,
}

function setup(error: { code: string; message: string } | null = null) {
  const sent: unknown[] = []
  const supabase = {
    from: (table: string) => ({
      insert: async (values: unknown) => (sent.push(["insert", table, values]), { error }),
      update: (values: unknown) => ({ eq: async (column: string, value: unknown) => (sent.push(["update", table, values, column, value]), { error }) }),
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { ...row, bundle_id: "5" }, error }) }),
        not: async () => ({ data: [{ bundle_id: "5" }, { bundle_id: 6 }], error }),
      }),
    }),
  }
  return { sent, store: createBundleStore(supabase as unknown as SupabaseClient) }
}

it("adds a bundle once", async () => {
  const { sent, store } = setup()
  expect(await store.add(bundle)).toBe(true)
  expect(sent).toEqual([["insert", "shopee_bundles", row]])
  expect(await setup({ code: "23505", message: "duplicate key" }).store.add(bundle)).toBe(false)
  await expect(setup({ code: "08006", message: "down" }).store.add(bundle)).rejects.toThrow("down")
})

it("reads it back as it was saved", async () => {
  expect(await setup().store.get("b1")).toEqual({ ...bundle, bundleId: 5 })
  expect(await setup().store.bundleIds()).toEqual([5, 6])
})

it("changes only what is given and writes the history", async () => {
  const { sent, store } = setup()
  await store.update("b1", { bundleId: 5 })
  await store.update("b1", { state: "stopped", stoppedAt: "2026-12-18T00:00:00.000Z", message: null })
  await store.log("b1", "me", "Approved")
  expect(sent).toEqual([
    ["update", "shopee_bundles", { bundle_id: 5 }, "id", "b1"],
    ["update", "shopee_bundles", { state: "stopped", stopped_at: "2026-12-18T00:00:00.000Z", message: null }, "id", "b1"],
    ["insert", "shopee_extras_log", { bundle_id: "b1", who: "me", what: "Approved" }],
  ])
})
