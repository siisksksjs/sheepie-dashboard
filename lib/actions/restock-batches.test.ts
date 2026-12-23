import { beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"

const server = vi.hoisted(() => ({ client: null as unknown }))
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => server.client }))

const { getInventoryPurchaseBatches } = await import("./restock-batches")

const tables = () => ({
  inventory_purchase_batches: [{ id: "b1", entry_date: "2026-12-05", created_at: "2026-12-05", restock_status: "in_transit" }],
  inventory_purchase_batch_items: [{ id: "i1", batch_id: "b1", sku: "Calmi-002", quantity: 300 }],
  products: [{ sku: "Calmi-002", name: "CalmiCloud Earplug Blue", variant: "Blue" }],
})

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("getInventoryPurchaseBatches", () => {
  it("gives the shipments with their products", async () => {
    server.client = fakeSupabase(tables())
    const [batch] = await getInventoryPurchaseBatches({ throwOnError: true })
    expect(batch).toMatchObject({ id: "b1", items: [{ sku: "Calmi-002", product_name: "CalmiCloud Earplug Blue", variant: "Blue" }] })
  })

  // The page must not say that nothing is on the way.
  it.each(["inventory_purchase_batches", "inventory_purchase_batch_items"])("fails when %s cannot be read", async (table) => {
    server.client = fakeSupabase(tables(), { failing: { [table]: "timeout" } })
    await expect(getInventoryPurchaseBatches({ throwOnError: true })).rejects.toThrow("Could not load incoming restock")
  })
})
