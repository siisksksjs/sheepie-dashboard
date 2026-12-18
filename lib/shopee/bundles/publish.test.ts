import { describe, expect, it, vi } from "vitest"

import { ShopeeApiError } from "../client"
import type { BundleClient, BundleTerms } from "./client"
import { publishBundle } from "./publish"

const terms: BundleTerms = {
  name: "Buy more", start: new Date("2026-12-17T03:10:00.500Z"), end: new Date("2026-12-31T16:59:00Z"), itemIds: [30, 20],
  tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }], maxSets: 10,
}
const timeout = () => new TypeError("fetch failed")

/** A Shopee that really keeps bundles. `before` and `after` fail a call before or after it took effect. */
function shopee({ before = {}, after = {}, existing = [] as [number, BundleTerms][], tamper = (bundle: BundleTerms) => bundle }: {
  before?: Record<string, Error>; after?: Record<string, Error>; existing?: [number, BundleTerms][]; tamper?: (bundle: BundleTerms) => BundleTerms
} = {}) {
  const bundles = new Map<number, BundleTerms>(existing)
  const calls: string[] = []
  const step = async <T>(name: string, act: () => T): Promise<T> => {
    calls.push(name)
    if (before[name]) throw before[name]
    const result = act()
    if (after[name]) throw after[name]
    return result
  }
  const whole = (date: Date) => new Date(Math.floor(date.getTime() / 1000) * 1000)
  const client: BundleClient = {
    create: (made) => step("create", () => (bundles.set(5, { ...made, itemIds: [] }), 5)),
    addItems: (id, itemIds) => step("items", () => void bundles.set(id, { ...bundles.get(id)!, itemIds: [...itemIds].sort((a, b) => a - b) })),
    read: (id) => step("read", () => tamper({ ...bundles.get(id)!, start: whole(bundles.get(id)!.start) })),
    listOpen: () => step("list", () => [...bundles].map(([id, { name, start }]) => ({ id, name, start: whole(start) }))),
    end: () => step("end", () => { throw new ShopeeApiError("bundle.x", "Only the ongoing bundle deal can be ended") }),
    remove: (id) => step("remove", () => void bundles.delete(id)),
  }
  return { client, bundles, calls }
}
async function send(fake: ReturnType<typeof shopee>) {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const saved: number[] = []
  const result = await publishBundle(terms, { client: fake.client, onCreated: async (id) => void saved.push(id), takenIds: async () => new Set<number>() })
  return { result, saved }
}

describe("publishBundle", () => {
  it("makes it, saves its ID before adding the products and reads it back", async () => {
    const fake = shopee()
    const { result, saved } = await send(fake)
    expect(result).toEqual({ state: "live", id: 5, message: null })
    expect(saved).toEqual([5])
    expect(fake.calls).toEqual(["list", "create", "items", "read"])
  })

  it.each<[string, Partial<BundleTerms>]>([
    ["another discount", { tiers: [{ pieces: 2, percent: 50 }, { pieces: 3, percent: 10 }] }],
    ["another number of pieces", { tiers: [{ pieces: 1, percent: 5 }, { pieces: 3, percent: 10 }] }],
    ["one step less", { tiers: [{ pieces: 2, percent: 5 }] }],
    ["more sets", { maxSets: 100 }],
    ["other products", { itemIds: [20] }],
    ["another end", { end: new Date("2027-01-31T16:59:00Z") }],
    ["another start", { start: new Date("2026-12-17T03:11:00Z") }],
  ])("takes it off again when Shopee saved %s", async (_, change) => {
    const fake = shopee({ tamper: (bundle) => ({ ...bundle, ...change }) })
    expect((await send(fake)).result).toMatchObject({ state: "failed", id: null, message: expect.stringMatching(/did not save .* as approved, so the bundle was taken off/) })
    expect(fake.bundles.size).toBe(0)
  })

  it("takes it off again when Shopee refused a product", async () => {
    const fake = shopee({ before: { items: new ShopeeApiError("bundle.bundle_deal_overlap_error", "Shopee API item: bundle.bundle_deal_overlap_error - The item is already in add on deal") } })
    expect((await send(fake)).result).toEqual({ state: "failed", id: null, message: "Shopee said: The item is already in add on deal" })
    expect(fake.bundles.size).toBe(0)
  })

  it("finds and removes one whose answer got lost, but not an older one with the same name", async () => {
    const fake = shopee({ after: { create: timeout() }, existing: [[1, terms]] })
    expect((await send(fake)).result.state).toBe("failed")
    expect([...fake.bundles.keys()]).toEqual([1])
  })

  it("is unclear when the answer got lost and Shopee does not show it", async () => {
    expect((await send(shopee({ before: { create: timeout() } }))).result).toEqual({
      state: "unclear", id: null, message: "The connection to Shopee failed before the bundle was complete. It may still be on Shopee.",
    })
  })
})
