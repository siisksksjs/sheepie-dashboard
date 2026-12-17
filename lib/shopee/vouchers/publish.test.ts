import { describe, expect, it, vi } from "vitest"

import { ShopeeApiError } from "../client"
import type { VoucherClient, VoucherRead, VoucherTerms } from "./client"
import { publishVoucher, stopVoucher } from "./publish"

const NOW = new Date("2026-12-17T03:00:00Z")
const terms: VoucherTerms = {
  name: "Add one more", code: "HEMAT", start: new Date("2026-12-17T03:10:00.500Z"), end: new Date("2026-12-31T16:59:00Z"),
  itemIds: [20, 30], shown: "everyone", percent: null, amount: 15_000, minSpend: 300_000, quantity: 100,
}
const refusal = (message: string) => new ShopeeApiError("voucher.some_error", `Shopee API /x: voucher.some_error - ${message}`)
const timeout = () => new TypeError("fetch failed")

/** A Shopee that really keeps vouchers. `before` and `after` fail a call before or after it took effect. */
function shopee({ before = {}, after = {}, existing = [] as [number, VoucherTerms][], now = NOW, tamper = (voucher: VoucherRead) => voucher }: {
  before?: Record<string, Error>; after?: Record<string, Error>; existing?: [number, VoucherTerms][]; now?: Date; tamper?: (voucher: VoucherRead) => VoucherRead
} = {}) {
  const vouchers = new Map<number, VoucherTerms>(existing)
  const calls: string[] = []
  const ended: number[] = []
  const step = async <T>(name: string, act: () => T): Promise<T> => {
    calls.push(name)
    if (before[name]) throw before[name]
    const result = act()
    if (after[name]) throw after[name]
    return result
  }
  const whole = (date: Date) => new Date(Math.floor(date.getTime() / 1000) * 1000)
  const client: VoucherClient = {
    create: (made) => step("create", () => (vouchers.set(5, made), 5)),
    read: (id) => step("read", () => {
      const made = vouchers.get(id)!
      return tamper({ ...made, start: whole(made.start), code: `SHEE${made.code}`, used: 0 })
    }),
    listOpen: () => step("list", () => [...vouchers].filter(([id]) => !ended.includes(id)).map(([voucherId, { name, start }]) => ({ voucherId, name, start: whole(start) }))),
    end: (id) => step("end", () => {
      if (vouchers.get(id)!.start > now) throw refusal("not started")
      ended.push(id)
    }),
    remove: (id) => step("remove", () => {
      if (vouchers.get(id)!.start <= now) throw refusal("already started")
      vouchers.delete(id)
    }),
  }
  return { client, vouchers, calls, ended }
}
const send = async (fake: ReturnType<typeof shopee>, taken = new Set<number>()) => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const saved: number[] = []
  const result = await publishVoucher(terms, { client: fake.client, onCreated: async (id) => void saved.push(id), takenIds: async () => taken })
  return { result, saved }
}

describe("publishVoucher", () => {
  it("sends it, saves its ID at once and reads the full code back", async () => {
    const fake = shopee()
    const { result, saved } = await send(fake)
    expect(result).toEqual({ state: "live", voucherId: 5, code: "SHEEHEMAT", message: null })
    expect(saved).toEqual([5])
    expect(fake.calls).toEqual(["list", "create", "read"])
  })

  it.each<[string, Partial<VoucherRead>]>([
    ["another amount", { amount: 150_000 }],
    ["a percentage", { percent: 15 }],
    ["another lowest spend", { minSpend: 30_000 }],
    ["other products", { itemIds: [20] }],
    ["the whole shop", { itemIds: null }],
    ["other buyers", { shown: "code" }],
    ["more uses", { quantity: 1000 }],
    ["another end", { end: new Date("2027-01-31T16:59:00Z") }],
    ["another start", { start: new Date("2026-12-17T03:11:00Z") }],
  ])("takes it off again when Shopee saved %s", async (_, change) => {
    const fake = shopee({ tamper: (voucher) => ({ ...voucher, ...change }) })
    const { result } = await send(fake)
    expect(result).toMatchObject({ state: "failed", voucherId: null, message: expect.stringMatching(/did not save .* as approved/) })
    expect(fake.vouchers.size).toBe(0)
  })

  it("says why Shopee refused, and looks for nothing", async () => {
    const fake = shopee({ before: { create: refusal("Duplicated voucher code.") } })
    expect((await send(fake)).result).toEqual({ state: "failed", voucherId: null, code: null, message: "Shopee said: Duplicated voucher code." })
    expect(fake.calls).toEqual(["list", "create"])
  })

  it("sends nothing when Shopee cannot be reached", async () => {
    const fake = shopee({ before: { list: timeout() } })
    expect((await send(fake)).result.state).toBe("failed")
    expect(fake.calls).toEqual(["list"])
  })

  it("finds and removes a voucher whose answer got lost, but no one else's", async () => {
    const fake = shopee({ after: { create: timeout() }, existing: [[1, terms], [2, { ...terms, name: "Other" }]] })
    expect((await send(fake)).result).toMatchObject({ state: "failed", voucherId: null })
    expect([...fake.vouchers.keys()]).toEqual([1, 2])
    const taken = shopee({ after: { create: timeout() } })
    await send(taken, new Set([5]))
    expect(taken.vouchers.has(5)).toBe(true)
  })

  it("is unclear when the answer got lost and Shopee does not show it yet", async () => {
    const fake = shopee({ before: { create: timeout() } })
    expect((await send(fake)).result).toMatchObject({ state: "unclear", voucherId: null, message: expect.stringMatching(/may still be on Shopee/) })
  })

  it("is unclear when it may still be there", async () => {
    const fake = shopee({ before: { read: timeout(), remove: timeout(), end: timeout() } })
    expect((await send(fake)).result).toMatchObject({ state: "unclear", voucherId: 5, message: expect.stringMatching(/may still be on Shopee/) })
  })
})

describe("stopVoucher", () => {
  const stop = (fake: ReturnType<typeof shopee>, voucherId: number | null, now = NOW) =>
    stopVoucher({ voucherId, name: terms.name, start: terms.start }, { client: fake.client, now: () => now, takenIds: async () => new Set() })

  it("deletes one that has not started and ends one that has", async () => {
    const early = shopee({ existing: [[5, terms]] })
    await stop(early, 5)
    expect(early.calls).toEqual(["remove"])
    const later = new Date("2026-12-18T00:00:00Z")
    const running = shopee({ existing: [[5, terms]], now: later })
    await stop(running, 5, later)
    expect(running.calls).toEqual(["end"])
  })

  it("finds one without an ID, and is fine when there is none", async () => {
    const fake = shopee({ existing: [[5, terms]] })
    expect(await stop(fake, null)).toBe(true)
    expect(fake.vouchers.size).toBe(0)
    expect(await stop(shopee(), null)).toBe(false)
  })

  it("is fine when someone ended it already, and fails when it is still there", async () => {
    const gone = shopee({ before: { remove: refusal("gone"), end: refusal("gone") } })
    await stop(gone, 5)
    const stuck = shopee({ existing: [[5, terms]], before: { remove: timeout(), end: timeout() } })
    await expect(stop(stuck, 5)).rejects.toThrow("fetch failed")
  })
})
