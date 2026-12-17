import { describe, expect, it } from "vitest"

import type { Draft, ExtrasCatalog, OpenOffer } from "@/lib/grow/extras"
import { ShopeeApiError } from "../client"
import type { DealRead, ExtrasClient } from "./client"
import { approveOffer, stopSavedOffer, updateSettings, type ExtrasStore, type StoredOffer } from "./service"

const NOW = new Date("2026-12-16T07:00:00Z")
const WHO = "owner@example.com"
const catalog: ExtrasCatalog = {
  feeRate: 0.28,
  packagingCost: 0,
  listings: [{ itemId: 10, label: "Pillow", price: 838_000, hasUnlinked: false }, { itemId: 20, label: "Eyemask", price: 218_000, hasUnlinked: false }],
  options: [
    { itemId: 10, modelId: 1, label: "Pillow", listing: "Pillow", isKit: false, packs: 1, price: 838_000, cost: 257_720, lowest: 358_000, withAds: null, counted: 78 },
    { itemId: 20, modelId: 2, label: "Eyemask Apricot", listing: "Eyemask", isKit: false, packs: 1, price: 218_000, cost: 62_000, lowest: 87_000, withAds: null, counted: 153 }],
}
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "6d3f1f0e-6c8a-4f0a-9d55-0d5d4c3b2a10", name: "Pillow + eye mask", mainItemIds: [10],
  extras: [{ itemId: 20, modelId: 2, price: 179_000 }], perOrder: 1, minSpend: null, startAt: null, endAt: "2026-12-30T16:59:00.000Z", ...extra,
})

function setup({ open = [] as OpenOffer[], offers = [] as StoredOffer[], connected = true, refuse = null as string | null } = {}) {
  const saved = new Map(offers.map((offer) => [offer.id, offer]))
  const log: [string | null, string, string][] = []
  const calls: string[] = []
  let deal: DealRead | null = null
  const client: ExtrasClient = {
    createDeal: async ({ name, start, end, perOrder, minSpend }) => {
      calls.push("create")
      deal = { name, start, end, perOrder, minSpend, kind: minSpend === null ? "extra" : "gift", mainItemIds: [], extras: [] }
      return 77
    },
    addMainItems: async (_id, items) => void (deal!.mainItemIds = items),
    addExtras: async (_id, extras) => {
      if (refuse) throw new ShopeeApiError("add_on.x", `Shopee API /x: add_on.x - ${refuse}`)
      deal!.extras = extras
    },
    readDeal: async () => deal!,
    listOpenDeals: async () => [],
    dealItemIds: async () => [],
    endDeal: async () => void calls.push("end"),
    deleteDeal: async () => void calls.push("delete"),
  }
  const store: ExtrasStore = {
    add: async (offer) => (saved.has(offer.id) ? false : (saved.set(offer.id, offer), true)),
    get: async (id) => saved.get(id) ?? null,
    update: async (id, change) => void saved.set(id, { ...saved.get(id)!, ...change }),
    log: async (offerId, who, what) => void log.push([offerId, who, what]),
    dealIds: async () => [...saved.values()].flatMap((offer) => offer.dealId ?? []),
    saveSettings: async (settings) => void calls.push(`settings ${settings.feeRate} ${settings.packagingCost}`),
  }
  const deps = { store, connect: async () => (connected ? client : null), load: async () => ({ catalog, open }), now: () => NOW }
  return { deps, saved, log, calls }
}

describe("approveOffer", () => {
  it("saves what was approved, sends it and writes it down", async () => {
    const { deps, saved, log } = setup()
    expect(await approveOffer(draft(), WHO, deps)).toEqual({ success: true, message: "Pillow + eye mask is on Shopee. It starts 16 Dec, 15:05." })
    expect(saved.get(draft().id)).toEqual({
      id: draft().id, name: "Pillow + eye mask",
      mainItems: [{ itemId: 10, label: "Pillow" }],
      extras: [{ itemId: 20, modelId: 2, label: "Eyemask Apricot", price: 179_000, normalPrice: 218_000, cost: 62_000 }],
      perOrder: 1, minSpend: null, startAt: "2026-12-16T08:05:00.000Z", endAt: "2026-12-30T16:59:00.000Z", createdAt: NOW.toISOString(),
      state: "live", dealId: 77, message: null, stoppedAt: null,
    })
    expect(log).toEqual([[draft().id, WHO, "Approved"], [draft().id, WHO, "On Shopee"]])
  })

  it("sends a gift deal and remembers what the gift costs", async () => {
    const { deps, saved } = setup()
    const gift = draft({ name: "Buy pillow, get mask", minSpend: 800_000, extras: [{ itemId: 20, modelId: 2, price: 0 }] })
    expect((await approveOffer(gift, WHO, deps)).success).toBe(true)
    expect(saved.get(gift.id)).toMatchObject({ state: "live", minSpend: 800_000, extras: [{ price: 0, normalPrice: 218_000, cost: 62_000 }] })
  })

  it("sends nothing when the same approval arrives twice", async () => {
    const { deps, calls } = setup()
    await Promise.all([approveOffer(draft(), WHO, deps), approveOffer(draft(), WHO, deps)])
    expect(calls).toEqual(["create"])
  })

  it.each<[string, unknown]>([
    ["a price under the limit", draft({ extras: [{ itemId: 20, modelId: 2, price: 17_900 }] })],
    ["an extra for free", draft({ extras: [{ itemId: 20, modelId: 2, price: 0 }] })],
    ["a gift with a price", draft({ minSpend: 800_000 })],
    ["something that is no offer", { hello: 1 }],
  ])("checks again on the server: %s", async (_what, input) => {
    const { deps, saved, calls } = setup()
    expect((await approveOffer(input, WHO, deps)).success).toBe(false)
    expect(saved.size).toBe(0)
    expect(calls).toEqual([])
  })

  it("saves nothing without a connection to Shopee", async () => {
    const { deps, saved } = setup({ connected: false })
    expect(await approveOffer(draft(), WHO, deps)).toMatchObject({ success: false, error: expect.stringMatching(/connection/) })
    expect(saved.size).toBe(0)
  })

  it("says why Shopee refused, and keeps no deal", async () => {
    const { deps, saved, log } = setup({ refuse: "The product is no stock" })
    expect(await approveOffer(draft(), WHO, deps)).toEqual({ success: false, error: "Shopee said: The product is no stock", canResend: true })
    expect(saved.get(draft().id)).toMatchObject({ state: "failed", dealId: null, message: "Shopee said: The product is no stock" })
    expect(log[1][2]).toMatch(/^Not sent/)
  })
})

describe("stopSavedOffer", () => {
  const offer = (extra: Partial<StoredOffer> = {}): StoredOffer => ({
    id: draft().id, name: "Pillow + eye mask", mainItems: [], extras: [], perOrder: 1, minSpend: null, startAt: "2026-12-16T06:00:00Z", endAt: "2026-12-30T16:59:00Z",
    createdAt: "2026-12-16T04:00:00Z", state: "live", dealId: 77, message: null, stoppedAt: null, ...extra,
  })

  it("ends a running offer and remembers when", async () => {
    const { deps, saved, log, calls } = setup({ offers: [offer()] })
    expect((await stopSavedOffer(offer().id, WHO, deps)).success).toBe(true)
    expect(calls).toEqual(["end"])
    expect(saved.get(offer().id)).toMatchObject({ state: "stopped", stoppedAt: NOW.toISOString() })
    expect(log).toEqual([[offer().id, WHO, "Stopped"]])
  })

  it("cleans up one that was cut off while sending", async () => {
    const { deps, saved } = setup({ offers: [offer({ state: "sending", dealId: null, startAt: "2026-12-16T09:00:00Z" })] })
    expect((await stopSavedOffer(offer().id, WHO, deps)).success).toBe(true)
    expect(saved.get(offer().id)!.state).toBe("stopped")
  })

  it.each<[string, Partial<StoredOffer>]>([
    ["still being sent", { state: "sending", createdAt: "2026-12-16T06:59:00Z" }],
    ["already over", { endAt: "2026-12-16T06:59:00Z" }],
    ["already stopped", { state: "stopped" }],
    ["never sent", { state: "failed", dealId: null }],
  ])("leaves one alone that is %s", async (_what, extra) => {
    const { deps, calls } = setup({ offers: [offer(extra)] })
    expect((await stopSavedOffer(offer().id, WHO, deps)).success).toBe(false)
    expect(calls).toEqual([])
  })

  it("keeps the offer as it was when Shopee does not stop it", async () => {
    const { deps, saved } = setup({ offers: [offer()] })
    const client = (await deps.connect())!
    const broken = { ...client, endDeal: async () => Promise.reject(new TypeError("fetch failed")), deleteDeal: async () => Promise.reject(new TypeError("fetch failed")), listOpenDeals: async () => [{ dealId: 77, name: "", start: NOW, end: NOW }] }
    const result = await stopSavedOffer(offer().id, WHO, { ...deps, connect: async () => broken })
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/not stopped/) })
    expect(saved.get(offer().id)!.state).toBe("live")
  })

  it("points to Seller Centre when the connection is broken, so a deal can always be stopped", async () => {
    const { deps } = setup({ offers: [offer()], connected: false })
    expect(await stopSavedOffer(offer().id, WHO, deps)).toMatchObject({ success: false, error: expect.stringMatching(/Seller Centre/) })
  })

  it("does not know other offers", async () => {
    expect((await stopSavedOffer("nope", WHO, setup().deps)).success).toBe(false)
    expect((await stopSavedOffer({}, WHO, setup().deps)).success).toBe(false)
  })
})

describe("updateSettings", () => {
  it("saves and writes down the new costs", async () => {
    const { deps, calls, log } = setup()
    expect((await updateSettings({ feePercent: 25, packagingCost: 4_000 }, WHO, deps)).success).toBe(true)
    expect(calls).toEqual(["settings 0.25 4000"])
    expect(log[0][2].replace(/ /g, " ")).toBe("Set the Shopee fee to 25% and packaging to Rp 4.000")
    expect((await updateSettings({ feePercent: 0.25, packagingCost: 0 }, WHO, deps)).success).toBe(false)
  })
})
