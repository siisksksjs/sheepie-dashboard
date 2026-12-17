import { describe, expect, it } from "vitest"

import type { ExtrasCatalog } from "@/lib/grow/extras"
import type { VoucherDraft } from "@/lib/grow/vouchers"
import { ShopeeApiError } from "../client"
import type { VoucherClient, VoucherTerms } from "./client"
import { approveVoucher, stopSavedVoucher, type StoredVoucher, type VoucherStore } from "./service"

const NOW = new Date("2026-12-17T03:00:00Z")
const WHO = "owner@example.com"
const catalog: ExtrasCatalog = {
  feeRate: 0.28, packagingCost: 0,
  listings: [{ itemId: 20, label: "Mask", price: 218_000, hasUnlinked: false }, { itemId: 30, label: "Plug", price: 88_000, hasUnlinked: false }],
  options: [[20, "Mask", 218_000, 62_000], [30, "Plug", 88_000, 10_000]].map(([itemId, label, price, cost]) => ({
    itemId: itemId as number, modelId: 1, label: label as string, listing: label as string, isKit: false, packs: 1, price: price as number,
    cost: cost as number, lowest: cost as number, withAds: null, counted: 50,
  })),
}
const draft = (extra: Partial<VoucherDraft> = {}): VoucherDraft => ({
  id: "11111111-1111-4111-8111-111111111111", name: "Add one more", code: "HEMAT", wholeShop: false, itemIds: [20, 30], shown: "everyone",
  percent: null, amount: 15_000, minSpend: 300_000, quantity: 100, startAt: null, endAt: "2026-12-31T16:59:00Z", ...extra,
})

function setup({ connected = true, refuse = "" } = {}) {
  const saved = new Map<string, StoredVoucher>()
  const log: string[] = []
  const calls: string[] = []
  let made: VoucherTerms | null = null
  const client: VoucherClient = {
    create: async (terms) => {
      calls.push("create")
      if (refuse) throw new ShopeeApiError("voucher.x", `Shopee API /x: voucher.x - ${refuse}`)
      made = terms
      return 5
    },
    read: async () => ({ ...made!, code: `SHEE${made!.code}`, used: 0 }),
    listOpen: async () => [],
    end: async () => void calls.push("end"),
    remove: async () => void calls.push("remove"),
  }
  const store: VoucherStore = {
    add: async (voucher) => (saved.has(voucher.id) ? false : (saved.set(voucher.id, voucher), true)),
    get: async (id) => saved.get(id) ?? null,
    update: async (id, change) => void saved.set(id, { ...saved.get(id)!, ...change }),
    voucherIds: async () => [...saved.values()].flatMap((voucher) => voucher.voucherId ?? []),
    log: async (_id, who, what) => void log.push(`${who}: ${what}`),
  }
  return { saved, log, calls, deps: { store, connect: async () => (connected ? client : null), load: async () => catalog, now: () => NOW } }
}

describe("approveVoucher", () => {
  it("saves it, sends it and keeps the code buyers type", async () => {
    const { deps, saved, log } = setup()
    expect(await approveVoucher(draft(), WHO, deps)).toEqual({ success: true, message: "Add one more is on Shopee. It starts 17 Dec, 10:10." })
    expect(saved.get(draft().id)).toEqual({
      id: draft().id, name: "Add one more", code: "SHEEHEMAT", items: [{ itemId: 20, label: "Mask" }, { itemId: 30, label: "Plug" }], shown: "everyone",
      percent: null, amount: 15_000, minSpend: 300_000, quantity: 100, startAt: "2026-12-17T03:10:00.000Z", endAt: "2026-12-31T16:59:00.000Z",
      createdAt: NOW.toISOString(), state: "live", voucherId: 5, message: null, stoppedAt: null,
    })
    expect(log).toEqual([`${WHO}: Approved`, `${WHO}: On Shopee`])
  })

  it("keeps no products for the whole shop", async () => {
    const { deps, saved } = setup()
    expect((await approveVoucher(draft({ wholeShop: true }), WHO, deps)).success).toBe(true)
    expect(saved.get(draft().id)!.items).toBeNull()
  })

  it("sends nothing when the same approval arrives twice", async () => {
    const { deps, calls } = setup()
    await Promise.all([approveVoucher(draft(), WHO, deps), approveVoucher(draft(), WHO, deps)])
    expect(calls).toEqual(["create"])
  })

  it.each<[string, unknown]>([["a loss", draft({ amount: 250_000 })], ["something else", { hello: 1 }]])("checks again on the server: %s", async (_, input) => {
    const { deps, saved, calls } = setup()
    expect((await approveVoucher(input, WHO, deps)).success).toBe(false)
    expect([saved.size, calls.length]).toEqual([0, 0])
  })

  it("saves nothing without a connection", async () => {
    const { deps, saved } = setup({ connected: false })
    expect(await approveVoucher(draft(), WHO, deps)).toMatchObject({ success: false, error: expect.stringMatching(/connection/) })
    expect(saved.size).toBe(0)
  })

  it("keeps what Shopee said when it refused", async () => {
    const { deps, saved, log } = setup({ refuse: "Duplicated voucher code." })
    expect(await approveVoucher(draft(), WHO, deps)).toEqual({ success: false, error: "Shopee said: Duplicated voucher code." })
    expect(saved.get(draft().id)).toMatchObject({ state: "failed", code: "HEMAT", voucherId: null })
    expect(log[1]).toMatch(/Not sent/)
  })
})

describe("stopSavedVoucher", () => {
  it("takes it off Shopee once", async () => {
    const { deps, saved, calls } = setup()
    await approveVoucher(draft(), WHO, deps)
    expect(await stopSavedVoucher(draft().id, WHO, deps)).toEqual({ success: true, message: "Add one more is stopped." })
    expect(saved.get(draft().id)).toMatchObject({ state: "stopped", stoppedAt: NOW.toISOString() })
    expect((await stopSavedVoucher(draft().id, WHO, deps)).success).toBe(false)
    expect(calls).toEqual(["create", "remove"])
  })

  it("knows nothing of other vouchers", async () => {
    const { deps } = setup()
    expect((await stopSavedVoucher("nope", WHO, deps)).success).toBe(false)
    expect((await stopSavedVoucher(5, WHO, deps)).success).toBe(false)
  })
})
