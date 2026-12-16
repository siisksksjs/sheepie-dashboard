import { describe, expect, it } from "vitest"

import { ShopeeApiError } from "../client"
import type { ExtrasClient } from "./client"
import { publishOffer, stopOffer, type OfferToSend } from "./publish"

const NOW = new Date("2026-12-16T07:00:00Z")
const offer: OfferToSend = {
  name: "Pillow + mask",
  start: new Date("2026-12-16T08:05:00Z"),
  end: new Date("2026-12-30T16:59:00Z"),
  perOrder: 1,
  minSpend: null,
  mainItemIds: [10],
  extras: [{ itemId: 20, modelId: 2, price: 179_000 }],
}
type Deal = { name: string; start: Date; end: Date; perOrder: number; minSpend: number | null; kind?: "extra" | "gift" | "other"; mainItemIds: number[]; extras: { itemId: number; modelId: number; price: number; limit: number }[] }
const refusal = (message: string) => new ShopeeApiError("add_on.some_error", `Shopee API /x: add_on.some_error - ${message}`)
const timeout = () => new TypeError("fetch failed")

/** A Shopee that really keeps deals. `before` and `after` fail a call before or after it took effect. */
function shopee({ before = {}, after = {}, existing = [] as [number, Deal][], now = NOW, tamper = (deal: Deal) => deal }: {
  before?: Record<string, Error>; after?: Record<string, Error>; existing?: [number, Deal][]; now?: Date; tamper?: (deal: Deal) => Deal
} = {}) {
  const deals = new Map<number, Deal>(existing)
  const calls: string[] = []
  const ended: number[] = []
  const step = async <T>(name: string, act: () => T): Promise<T> => {
    calls.push(name)
    if (before[name]) throw before[name]
    const result = act()
    if (after[name]) throw after[name]
    return result
  }
  const client: ExtrasClient = {
    createDeal: ({ name, start, end, perOrder, minSpend }) => step("create", () => (deals.set(77, { name, start, end, perOrder, minSpend, mainItemIds: [], extras: [] }), 77)),
    addMainItems: (id, items) => step("main", () => void (deals.get(id)!.mainItemIds = items)),
    addExtras: (id, extras) => step("extras", () => void (deals.get(id)!.extras = extras)),
    readDeal: (id) => step("read", () => {
      const made = tamper(deals.get(id)!)
      return { ...made, kind: made.kind ?? (made.minSpend === null ? "extra" as const : "gift" as const) }
    }),
    listOpenDeals: () => step("list", () => [...deals].filter(([id]) => !ended.includes(id)).map(([dealId, { name, start, end }]) => ({ dealId, name, start, end }))),
    dealItemIds: (id) => step("items", () => [...deals.get(id)!.mainItemIds, ...deals.get(id)!.extras.map((extra) => extra.itemId)]),
    endDeal: (id) => step("end", () => {
      if (deals.get(id)!.start > now) throw refusal("Only the ongoing promotion can be ended")
      ended.push(id)
    }),
    deleteDeal: (id) => step("delete", () => {
      if (deals.get(id)!.start <= now) throw refusal("Only upcoming add on deal can be deleted")
      deals.delete(id)
    }),
  }
  return { client, deals, calls, ended }
}
const deal = (extra: Partial<Deal> = {}): Deal => ({ ...offer, extras: [{ itemId: 20, modelId: 2, price: 179_000, limit: 1 }], ...extra })
const send = async (fake: ReturnType<typeof shopee>, taken = new Set<number>(), toSend = offer) => {
  const saved: number[] = []
  const result = await publishOffer(toSend, { client: fake.client, onCreated: async (id) => void saved.push(id), takenIds: async () => taken })
  return { result, saved }
}

describe("publishOffer", () => {
  it("sends the offer, saves its ID at once and checks what Shopee made of it", async () => {
    const fake = shopee()
    const { result, saved } = await send(fake)
    expect(result).toEqual({ state: "live", dealId: 77, message: null })
    expect(saved).toEqual([77])
    expect(fake.deals.get(77)).toMatchObject({ mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000, limit: 1 }] })
    expect(fake.calls).toEqual(["list", "create", "main", "extras", "read"])
  })

  it("does not start when a Seller Centre deal uses a product at the same time", async () => {
    const gift = deal({ name: "buy cervi get calmi", mainItemIds: [10], extras: [], start: NOW, end: new Date("2026-12-17T00:00:00Z") })
    const fake = shopee({ existing: [[5, gift]] })
    const { result } = await send(fake)
    expect(result.state).toBe("failed")
    expect(result.message).toContain('"buy cervi get calmi"')
    expect(fake.calls).not.toContain("create")
    const later = shopee({ existing: [[5, { ...gift, start: new Date("2027-01-02T00:00:00Z"), end: new Date("2027-01-03T00:00:00Z") }]] })
    expect((await send(later)).result.state).toBe("live")
  })

  it.each(["main", "extras", "read"])("removes the deal when Shopee refuses at %s", async (name) => {
    const fake = shopee({ before: { [name]: refusal("The product is no stock") } })
    const { result } = await send(fake)
    expect(result).toEqual({ state: "failed", dealId: null, message: "Shopee said: The product is no stock" })
    expect(fake.deals.size).toBe(0)
  })

  it.each<[string, (deal: Deal) => Deal]>([
    ["another price", (made) => ({ ...made, extras: [{ ...made.extras[0], price: 17_900 }] })],
    ["a missing extra", (made) => ({ ...made, extras: [] })],
    ["a surprise extra", (made) => ({ ...made, extras: [...made.extras, { itemId: 20, modelId: 9, price: 1, limit: 1 }] })],
    ["another main product", (made) => ({ ...made, mainItemIds: [10, 11] })],
    ["another end", (made) => ({ ...made, end: new Date("2027-12-30T00:00:00Z") })],
    ["another limit", (made) => ({ ...made, perOrder: 5 })],
    ["another limit on the extra itself", (made) => ({ ...made, extras: [{ ...made.extras[0], limit: 50 }] })],
    ["another kind", (made) => ({ ...made, kind: "other" })],
    ["a lowest spend", (made) => ({ ...made, minSpend: 800_000 })],
  ])("removes the deal when it reads back with %s", async (_what, tamper) => {
    const fake = shopee({ tamper })
    const { result } = await send(fake)
    expect(result.state).toBe("failed")
    expect(result.message).toMatch(/did not save/)
    expect(fake.deals.size).toBe(0)
  })

  describe("a gift deal", () => {
    const gift: OfferToSend = { ...offer, minSpend: 800_000, extras: [{ itemId: 30, modelId: 5, price: 0 }] }

    it("is sent and checked like any other offer", async () => {
      const fake = shopee()
      expect((await send(fake, new Set(), gift)).result).toEqual({ state: "live", dealId: 77, message: null })
      expect(fake.deals.get(77)).toMatchObject({ minSpend: 800_000, extras: [{ itemId: 30, modelId: 5, price: 0, limit: 1 }] })
    })

    it.each<[string, (deal: Deal) => Deal]>([
      ["another lowest spend", (made) => ({ ...made, minSpend: 80_000 })],
      ["a price on the gift", (made) => ({ ...made, extras: [{ ...made.extras[0], price: 108_000 }] })],
      ["no lowest spend", (made) => ({ ...made, minSpend: null })],
      ["more gifts per order", (made) => ({ ...made, perOrder: 3 })],
    ])("is removed when it reads back with %s", async (_what, tamper) => {
      const fake = shopee({ tamper })
      expect((await send(fake, new Set(), gift)).result.state).toBe("failed")
      expect(fake.deals.size).toBe(0)
    })
  })

  it("finds and removes a deal whose answer never arrived", async () => {
    const fake = shopee({ after: { create: timeout() } })
    const { result } = await send(fake)
    expect(result.state).toBe("failed")
    expect(fake.deals.size).toBe(0)
  })

  it("does not take a Shopee fault for a clear no", async () => {
    const fake = shopee({ after: { create: new ShopeeApiError("error_server", "Shopee API /x: error_server - Something wrong. Please try later.") } })
    expect((await send(fake)).result.state).toBe("failed")
    expect(fake.deals.size).toBe(0)
  })

  it("leaves a twin with the same name from before alone", async () => {
    const twin = deal({ mainItemIds: [99], extras: [] })
    const fake = shopee({ existing: [[5, twin]], after: { create: timeout() } })
    await send(fake)
    expect([...fake.deals.keys()]).toEqual([5])
  })

  it("says so when it cannot know what Shopee has", async () => {
    const list = shopee({ after: { create: timeout() } })
    let asked = 0
    const original = list.client.listOpenDeals
    list.client.listOpenDeals = async () => (++asked > 1 ? Promise.reject(timeout()) : original())
    expect((await send(list)).result).toMatchObject({ state: "unclear", dealId: null })

    const stuck = shopee({ before: { extras: refusal("no"), delete: timeout() } })
    expect((await send(stuck)).result).toMatchObject({ state: "unclear", dealId: 77 })
  })

  it("keeps the ID when the removal failed, even if Shopee's list does not show the deal yet", async () => {
    const fake = shopee({ before: { read: timeout(), delete: timeout() } })
    fake.client.listOpenDeals = async () => []
    expect((await send(fake)).result).toMatchObject({ state: "unclear", dealId: 77 })
    expect(fake.deals.size).toBe(1)
  })

  it("does not remove a deal that another offer made at the same moment", async () => {
    const fake = shopee({ before: { create: timeout() } })
    let asked = 0
    fake.client.listOpenDeals = async () => (++asked > 1 ? [{ dealId: 90, name: offer.name, start: offer.start, end: offer.end }] : [])
    fake.deals.set(90, deal())
    expect((await send(fake, new Set([90]))).result.state).toBe("failed")
    expect([...fake.deals.keys()]).toEqual([90])
  })

  it("says something useful when Shopee gives a code without words", async () => {
    const fake = shopee({ before: { create: new ShopeeApiError("error_param", "Shopee API /x: error_param -") } })
    expect((await send(fake)).result.message).toBe("Shopee said: error_param")
  })

  it("removes the deal when its ID cannot be saved", async () => {
    const fake = shopee()
    const result = await publishOffer(offer, { client: fake.client, onCreated: async () => Promise.reject(new Error("database is down")), takenIds: async () => new Set() })
    expect(result.state).toBe("failed")
    expect(fake.deals.size).toBe(0)
  })

  it("never shows a token or an address", async () => {
    const fake = shopee({ before: { create: new Error("GET https://partner.shopeemobile.com/x?access_token=abc failed") } })
    expect((await send(fake)).result.message).not.toMatch(/https|abc/)
  })
})

describe("stopOffer", () => {
  const stop = (fake: ReturnType<typeof shopee>, dealId: number | null = 77, taken = new Set<number>()) => stopOffer({ dealId, name: offer.name, start: offer.start }, { client: fake.client, now: () => NOW, takenIds: async () => taken })

  it("deletes one that has not started", async () => {
    const fake = shopee({ existing: [[77, deal()]] })
    await stop(fake)
    expect(fake.calls).toEqual(["delete"])
  })

  it("ends one that is running", async () => {
    const fake = shopee({ existing: [[77, deal({ start: new Date("2026-12-16T06:00:00Z") })]] })
    await stopOffer({ dealId: 77, name: offer.name, start: new Date("2026-12-16T06:00:00Z") }, { client: fake.client, now: () => NOW, takenIds: async () => new Set() })
    expect(fake.ended).toEqual([77])
  })

  it("still stops one that started a moment ago by Shopee's clock", async () => {
    const fake = shopee({ existing: [[77, deal()]], now: new Date("2026-12-16T08:05:01Z") })
    await stop(fake)
    expect(fake.ended).toEqual([77])
  })

  it("is fine with one that is already gone", async () => {
    const fake = shopee({ before: { delete: refusal("The add on deal not existed"), end: refusal("The add on deal not existed") } })
    await expect(stop(fake)).resolves.toBeUndefined()
  })

  it("fails when Shopee still has it", async () => {
    const fake = shopee({ existing: [[77, deal()]], before: { delete: timeout(), end: timeout() } })
    await expect(stop(fake)).rejects.toThrow()
  })

  it("finds one without an ID by its name and start", async () => {
    const fake = shopee({ existing: [[77, deal()], [78, deal({ start: new Date("2026-12-20T00:00:00Z") })]] })
    await stop(fake, null)
    expect([...fake.deals.keys()]).toEqual([78])
    await expect(stop(fake, null)).resolves.toBeUndefined()
  })

  it("leaves another offer with the same name and start alone", async () => {
    const fake = shopee({ existing: [[77, deal()]] })
    await stop(fake, null, new Set([77]))
    expect([...fake.deals.keys()]).toEqual([77])
  })
})
