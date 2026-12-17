import type { SupabaseClient } from "@supabase/supabase-js"
import { expect, it } from "vitest"

import type { StoredVoucher } from "./service"
import { createVoucherStore } from "./store"

const voucher: StoredVoucher = {
  id: "v1", name: "Add one more", code: "HEMAT", items: [{ itemId: 20, label: "Mask" }], shown: "everyone", percent: null, amount: 15_000, minSpend: 300_000,
  quantity: 100, startAt: "2026-12-17T03:10:00.000Z", endAt: "2026-12-31T16:59:00.000Z", createdAt: "2026-12-17T03:00:00.000Z",
  state: "sending", voucherId: null, message: null, stoppedAt: null,
}
const row = {
  id: "v1", name: "Add one more", code: "HEMAT", items: voucher.items, shown: "everyone", percent: null, amount: 15_000, min_spend: 300_000, quantity: 100,
  start_at: voucher.startAt, end_at: voucher.endAt, created_at: voucher.createdAt, state: "sending", voucher_id: null, message: null, stopped_at: null,
}

function setup(error: { code: string; message: string } | null = null) {
  const sent: unknown[] = []
  const supabase = {
    from: (table: string) => ({
      insert: async (values: unknown) => (sent.push(["insert", table, values]), { error }),
      update: (values: unknown) => ({ eq: async (column: string, value: unknown) => (sent.push(["update", table, values, column, value]), { error }) }),
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { ...row, amount: "15000", min_spend: "300000", voucher_id: "5" }, error }) }),
        not: async () => ({ data: [{ voucher_id: "5" }, { voucher_id: 6 }], error }),
      }),
    }),
  }
  return { sent, store: createVoucherStore(supabase as unknown as SupabaseClient) }
}

it("adds a voucher once", async () => {
  const { sent, store } = setup()
  expect(await store.add(voucher)).toBe(true)
  expect(sent).toEqual([["insert", "shopee_vouchers", row]])
  expect(await setup({ code: "23505", message: "duplicate key" }).store.add(voucher)).toBe(false)
  await expect(setup({ code: "08006", message: "down" }).store.add(voucher)).rejects.toThrow("down")
})

it("reads it back as it was saved", async () => {
  expect(await setup().store.get("v1")).toEqual({ ...voucher, voucherId: 5 })
  expect(await setup().store.voucherIds()).toEqual([5, 6])
})

it("changes only what is given and writes the history", async () => {
  const { sent, store } = setup()
  await store.update("v1", { voucherId: 5 })
  await store.update("v1", { state: "live", code: "SHEEHEMAT", message: null })
  await store.log("v1", "me", "Approved")
  expect(sent).toEqual([
    ["update", "shopee_vouchers", { voucher_id: 5 }, "id", "v1"],
    ["update", "shopee_vouchers", { state: "live", code: "SHEEHEMAT", message: null }, "id", "v1"],
    ["insert", "shopee_extras_log", { voucher_id: "v1", who: "me", what: "Approved" }],
  ])
})
