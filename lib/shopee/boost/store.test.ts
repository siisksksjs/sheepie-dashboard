import type { SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it } from "vitest"

import { DEFAULT_BOOST } from "@/lib/grow/boost"
import { createBoostStore } from "./store"

/** Records every write and answers reads from `data`. */
function setup(data: Record<string, unknown[]> = {}, error: { message: string } | null = null) {
  const sent: unknown[][] = []
  const query = (table: string) => {
    const chain = {
      select: () => chain,
      not: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: data[table]?.[0] ?? null, error }),
      single: async () => ({ data: data[table]?.[0] ?? null, error }),
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: data[table] ?? [], error }).then(done),
    }
    return chain
  }
  const supabase = {
    from: (table: string) => ({
      ...query(table),
      upsert: async (values: unknown, options: unknown) => (sent.push(["upsert", table, values, options]), { error }),
      insert: (values: unknown) => (sent.push(["insert", table, values]), query(table)),
      update: (values: unknown) => ({ eq: async (column: string, value: unknown) => (sent.push(["update", table, values, column, value]), { error }) }),
    }),
  }
  return { sent, store: createBoostStore(supabase as unknown as SupabaseClient) }
}

const NOW = new Date("2026-12-19T01:05:00Z")

describe("boost store", () => {
  it("starts from the defaults before anything is saved", async () => {
    expect(await setup().store.settings()).toEqual(DEFAULT_BOOST)
  })

  it("reads the saved settings, with ids that come back as text", async () => {
    const { store } = setup({ shopee_boost_settings: [{ enabled: true, item_ids: ["25697801158"] }] })
    expect(await store.settings()).toEqual({ enabled: true, itemIds: [25697801158] })
  })

  it("saves the settings in their one row, with who changed them", async () => {
    const { sent, store } = setup()
    await store.saveSettings({ enabled: true, itemIds: [40426532493] }, "tim", NOW)
    expect(sent).toEqual([
      [
        "upsert",
        "shopee_boost_settings",
        { id: true, enabled: true, item_ids: [40426532493], updated_at: NOW.toISOString(), updated_by: "tim" },
        { onConflict: "id" },
      ],
    ])
  })

  it("notes a run and what came of it", async () => {
    const { sent, store } = setup({ shopee_boost_runs: [{ id: "7" }] })
    expect(await store.runStarted(NOW)).toBe(7)
    await store.runFinished(7, { status: "failed", boosted: [40426532493], refused: [{ itemId: 25697801158, reason: "limit" }], message: "x" }, NOW)
    expect(sent).toEqual([
      ["insert", "shopee_boost_runs", { started_at: NOW.toISOString() }],
      [
        "update",
        "shopee_boost_runs",
        { status: "failed", boosted: [40426532493], refused: [{ itemId: 25697801158, reason: "limit" }], message: "x", finished_at: NOW.toISOString() },
        "id",
        7,
      ],
    ])
  })

  it("reads recent finished runs, newest first", async () => {
    const { store } = setup({
      shopee_boost_runs: [
        { status: "ok", finished_at: "2026-12-19T01:05:09Z", boosted: ["40426532493"], refused: [], message: null },
        { status: "failed", finished_at: "2026-12-19T00:05:03Z", boosted: [], refused: [{ itemId: 25697801158, reason: "limit" }], message: "m" },
      ],
    })
    expect(await store.recentRuns()).toEqual([
      { status: "ok", at: "2026-12-19T01:05:09Z", boosted: [40426532493], refused: [], message: null },
      { status: "failed", at: "2026-12-19T00:05:03Z", boosted: [], refused: [{ itemId: 25697801158, reason: "limit" }], message: "m" },
    ])
  })

  it("counts failed runs in a row from the newest", async () => {
    const run = (status: string) => ({ status, finished_at: NOW.toISOString(), boosted: [], refused: [], message: null })
    expect(await setup({ shopee_boost_runs: [run("failed"), run("failed"), run("ok"), run("failed")] }).store.failedRunsInARow()).toBe(2)
    expect(await setup({ shopee_boost_runs: [run("off"), run("failed")] }).store.failedRunsInARow()).toBe(0)
  })

  it("says which read or write broke", async () => {
    await expect(setup({}, { message: "denied" }).store.settings()).rejects.toThrow("Boost store settings failed: denied")
  })
})
