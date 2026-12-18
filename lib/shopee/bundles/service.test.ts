import { describe, expect, it, vi } from "vitest"

import type { BundleDraft } from "@/lib/grow/bundles"
import type { ExtrasCatalog, OpenOffer } from "@/lib/grow/extras"
import type { BundleClient, BundleTerms } from "./client"
import { approveBundle, stopSavedBundle, type BundleStore, type StoredBundle } from "./service"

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
const tiers = [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }]
const draft = (extra: Partial<BundleDraft> = {}): BundleDraft => ({
  id: "11111111-1111-4111-8111-111111111111", name: "Buy more", itemIds: [20, 30], tiers, maxSets: 10, startAt: null, endAt: "2026-12-31T16:59:00Z", ...extra,
})

function setup({ connected = true, lost = false, open = [] as OpenOffer[] } = {}) {
  vi.spyOn(console, "error").mockImplementation(() => {})
  let now = NOW
  const saved = new Map<string, StoredBundle>()
  const log: string[] = []
  const calls: string[] = []
  let made: BundleTerms | null = null
  const client: BundleClient = {
    create: async (terms) => {
      calls.push("create")
      if (lost) throw new TypeError("fetch failed")
      made = terms
      return 5
    },
    addItems: async () => void calls.push("items"),
    read: async () => made!,
    listOpen: async () => [],
    end: async () => void calls.push("end"),
    remove: async () => void calls.push("remove"),
  }
  const store: BundleStore = {
    add: async (bundle) => (saved.has(bundle.id) ? false : (saved.set(bundle.id, bundle), true)),
    get: async (id) => saved.get(id) ?? null,
    update: async (id, change) => void saved.set(id, { ...saved.get(id)!, ...change }),
    bundleIds: async () => [...saved.values()].flatMap((bundle) => bundle.bundleId ?? []),
    log: async (_id, who, what) => void log.push(`${who}: ${what}`),
  }
  return {
    later: (minutes: number) => void (now = new Date(now.getTime() + minutes * 60_000)), saved, log, calls,
    deps: { store, connect: async () => (connected ? client : null), load: async () => ({ catalog, open }), now: () => now },
  }
}

describe("approveBundle", () => {
  it("saves it and sends it", async () => {
    const { deps, saved, log, calls } = setup()
    expect(await approveBundle(draft(), WHO, deps)).toEqual({ success: true, message: "Buy more is on Shopee. It starts 17 Dec, 10:10." })
    expect(saved.get(draft().id)).toEqual({
      id: draft().id, name: "Buy more", items: [{ itemId: 20, label: "Mask" }, { itemId: 30, label: "Plug" }], tiers, maxSets: 10,
      startAt: "2026-12-17T03:10:00.000Z", endAt: "2026-12-31T16:59:00.000Z", createdAt: NOW.toISOString(), state: "live", bundleId: 5, message: null, stoppedAt: null,
    })
    expect(log).toEqual([`${WHO}: Approved`, `${WHO}: On Shopee`])
    expect(await approveBundle(draft(), WHO, deps)).toEqual({ success: false, error: "This bundle was already sent. Look at it in the list." })
    expect(calls).toEqual(["create", "items"])
  })

  it.each<[string, unknown, OpenOffer[]]>([
    ["a loss", draft({ tiers: [{ pieces: 2, percent: 89 }] }), []],
    ["something else", { hello: 1 }, []],
    ["a product in another deal", draft(), [{ name: "Pillow + mask", itemIds: [20], startAt: "2026-12-16T00:00:00Z", endAt: "2026-12-31T16:59:00Z" }]],
  ])("checks again on the server: %s", async (_, input, open) => {
    const { deps, saved, calls } = setup({ open })
    expect((await approveBundle(input, WHO, deps)).success).toBe(false)
    expect([saved.size, calls.length]).toEqual([0, 0])
  })

  it("saves nothing without a connection", async () => {
    const { deps, saved } = setup({ connected: false })
    expect(await approveBundle(draft(), WHO, deps)).toMatchObject({ success: false, error: expect.stringMatching(/connection/) })
    expect(saved.size).toBe(0)
  })
})

describe("stopSavedBundle", () => {
  it("takes it off Shopee once", async () => {
    const { deps, saved, calls, later } = setup()
    await approveBundle(draft(), WHO, deps)
    later(60)
    expect(await stopSavedBundle(draft().id, WHO, deps)).toEqual({ success: true, message: "Buy more is stopped." })
    expect(saved.get(draft().id)).toMatchObject({ state: "stopped" })
    expect(await stopSavedBundle(draft().id, WHO, deps)).toEqual({ success: false, error: "This bundle is already over." })
    expect(calls).toEqual(["create", "items", "end"])
  })

  it("only calls a lost one stopped once Shopee had time to show it", async () => {
    const { deps, saved, later } = setup({ lost: true })
    await approveBundle(draft(), WHO, deps)
    expect(await stopSavedBundle(draft().id, WHO, deps)).toEqual({ success: false, error: expect.stringMatching(/does not show this bundle.*10:10/) })
    later(11)
    expect((await stopSavedBundle(draft().id, WHO, deps)).success).toBe(true)
    expect(saved.get(draft().id)!.state).toBe("stopped")
  })

  it("knows nothing of other bundles", async () => {
    expect((await stopSavedBundle("nope", WHO, setup().deps)).success).toBe(false)
  })
})
