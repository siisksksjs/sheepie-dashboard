import { describe, expect, it } from "vitest"

import { DEFAULT_FLASH, type FlashItem, type FlashSettings, type Slot } from "@/lib/grow/flash-sales"
import type { OfferModel } from "@/lib/grow/offers"
import { ShopeeApiError } from "../client"
import type { Discount, ModelPrice } from "../insights/client"
import type { FlashClient, FlashOnShopee, SessionOnShopee } from "./client"
import { runFlashSales, type FlashDeps } from "./run"
import type { FlashStore, SavedSession } from "./store"

const NOW = new Date("2026-12-18T07:00:00Z")
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000)

const EARPLUG = 307549315765
const APRICOT = 292953005422
const BLUE = 292953005431
const PILLOW = 435804255043
const EARPLUG_ITEM = 40426532493
const MASK_ITEM = 55952823103
const PILLOW_ITEM = 25697801158

// Starts 4, 10, 22, 28, 34 and 46 hours from now: the first five are within 36 hours.
const SLOTS: Slot[] = [[1, 4, 6], [2, 10, 12], [3, 22, 6], [4, 28, 6], [5, 34, 12], [6, 46, 6]].map(([timeslotId, start, length]) => ({
  timeslotId, start: at(start), end: at(start + length),
}))

const model = (itemId: number, modelId: number, name: string, extra: Partial<OfferModel> = {}): OfferModel => ({
  itemId, modelId, sku: name, name, isKit: false, parts: [], packs: 1, price: 0, cost: 10_000, stock: 50, safe: { withAds: 40_000, asExtra: 14_000 }, ...extra,
})
const MODELS = [
  model(EARPLUG_ITEM, EARPLUG, "Earplug"),
  model(MASK_ITEM, APRICOT, "Eye mask Apricot"),
  model(MASK_ITEM, BLUE, "Eye mask Blue"),
  model(PILLOW_ITEM, PILLOW, "Pillow", { safe: { withAds: 509_000, asExtra: 358_000 } }),
]
const price = (itemId: number, modelId: number, originalPrice: number, currentPrice: number): ModelPrice => ({ itemId, modelId, originalPrice, currentPrice, stock: 40 })
const PRICES = [
  price(EARPLUG_ITEM, EARPLUG, 108_000, 88_000),
  price(MASK_ITEM, APRICOT, 289_000, 218_000),
  price(MASK_ITEM, BLUE, 289_000, 218_000),
  price(PILLOW_ITEM, PILLOW, 1_399_000, 838_000),
]
const promo = (discountId: number, rows: [number, number, number][]): Discount => ({
  discountId, name: `promo ${discountId}`, startAt: at(-500), endAt: at(3000), prices: rows.map(([itemId, modelId, p]) => ({ itemId, modelId, price: p })),
})
const DISCOUNTS = [
  promo(1, [[EARPLUG_ITEM, EARPLUG, 88_000]]),
  promo(2, [[MASK_ITEM, APRICOT, 218_000], [MASK_ITEM, BLUE, 218_000]]),
  promo(3, [[PILLOW_ITEM, PILLOW, 838_000]]),
]

type FakeSession = SessionOnShopee & { models: Map<number, FlashOnShopee & { itemId: number }> }

/** Shopee's shop flash sales, as they behave. */
function fakeShopee(slots = SLOTS) {
  const sessions: FakeSession[] = []
  const calls: string[] = []
  const refuse = new Map<number, string>()
  const savedPrice = new Map<number, number>()
  const shopee = { sessions, calls, refuse, savedPrice, loseNextCreate: false, events: [] as string[] }
  const find = (id: number) => {
    const session = sessions.find((s) => s.flashSaleId === id)
    if (!session) throw new ShopeeApiError("shop_flash_sale_not_exist", "Shopee API: shop_flash_sale_not_exist - not found")
    return session
  }
  let nextId = 900
  const flash: FlashClient = {
    async slots(from, to) {
      calls.push("slots")
      return slots.filter((slot) => slot.end > from && slot.start < to)
    },
    async minDiscountPercent() {
      calls.push("criteria")
      return 5
    },
    async create(timeslotId) {
      calls.push(`create ${timeslotId}`)
      shopee.events.push(`create ${timeslotId}`)
      const slot = slots.find((s) => s.timeslotId === timeslotId)!
      if (sessions.some((s) => s.timeslotId === timeslotId && s.status !== 0)) {
        throw new ShopeeApiError("shop_flash_sale_already_exist", "Shopee API: shop_flash_sale_already_exist - exists")
      }
      const flashSaleId = nextId++
      sessions.push({ flashSaleId, timeslotId, start: slot.start, end: slot.end, status: 1, type: 1, clicks: 0, reminders: 0, models: new Map() })
      if (shopee.loseNextCreate) {
        shopee.loseNextCreate = false
        throw new ShopeeApiError("http_timeout", "Shopee API: timed out")
      }
      return flashSaleId
    },
    async add(flashSaleId, items) {
      calls.push(`add ${flashSaleId}`)
      const session = find(flashSaleId)
      const failed: { modelId: number; reason: string }[] = []
      for (const item of items.filter((i) => i.result === "on")) {
        const reason = refuse.get(item.modelId)
        if (reason) failed.push({ modelId: item.modelId, reason })
        else session.models.set(item.modelId, { itemId: item.itemId, modelId: item.modelId, price: savedPrice.get(item.modelId) ?? item.flashPrice, stock: item.stock, on: true, reason: null })
      }
      return failed
    },
    async read(flashSaleId) {
      calls.push(`read ${flashSaleId}`)
      return [...find(flashSaleId).models.values()].map(({ modelId, price, stock, on, reason }) => ({ modelId, price, stock, on, reason }))
    },
    async list(from, to) {
      calls.push("list")
      return sessions
        .filter((s) => s.start >= from && s.start <= to)
        .map(({ flashSaleId, timeslotId, start, end, status, type, clicks, reminders }) => ({ flashSaleId, timeslotId, start, end, status, type, clicks, reminders }))
    },
    async remove(flashSaleId) {
      calls.push(`remove ${flashSaleId}`)
      find(flashSaleId).status = 0
    },
    async switchOff(flashSaleId) {
      calls.push(`switchOff ${flashSaleId}`)
      find(flashSaleId).status = 2
    },
    async switchOffItems(flashSaleId, items) {
      calls.push(`switchOffItems ${flashSaleId} ${items.map((i) => i.modelId).join(",")}`)
      for (const item of items) find(flashSaleId).models.get(item.modelId)!.on = false
    },
  }
  // The same object the fake reads its switches from, so a test can flip them.
  return Object.assign(shopee, { flash, sessionIn: (timeslotId: number) => sessions.filter((s) => s.timeslotId === timeslotId && s.status !== 0) })
}

/** The tables, in memory. */
function memoryStore(settings: FlashSettings = { ...DEFAULT_FLASH, enabled: true }, events: string[] = []) {
  const rows = new Map<number, SavedSession>()
  const runs: { status: string | null; message: string | null }[] = []
  const store: FlashStore = {
    settings: async () => settings,
    saveSettings: async () => {},
    sessions: async (since) => [...rows.values()].filter((row) => row.end >= since).map((row) => structuredClone(row)),
    noteBooking: async (slot) => {
      events.push(`note ${slot.timeslotId}`)
      rows.set(slot.timeslotId, { timeslotId: slot.timeslotId, flashSaleId: null, start: slot.start, end: slot.end, state: "booking", items: [], clicks: null, reminders: null, message: null })
    },
    update: async (timeslotId, change) => {
      const row = rows.get(timeslotId)!
      rows.set(timeslotId, { ...row, ...structuredClone(change) })
    },
    runStarted: async () => runs.push({ status: null, message: null }),
    runFinished: async (id, status, message) => void (runs[id - 1] = { status, message }),
    failedRunsInARow: async () => 0,
  }
  return { store, rows, runs, row: (timeslotId: number) => rows.get(timeslotId)! }
}

function setup({ settings = { ...DEFAULT_FLASH, enabled: true }, prices = PRICES, discounts = DISCOUNTS }: { settings?: FlashSettings; prices?: ModelPrice[]; discounts?: Discount[] } = {}) {
  const shopee = fakeShopee()
  const memory = memoryStore(settings, shopee.events)
  const world = { now: NOW, prices, discounts, connected: true }
  const deps: FlashDeps = {
    store: memory.store,
    now: () => world.now,
    connect: async () =>
      world.connected ? { flash: shopee.flash, prices: async () => structuredClone(world.prices), discounts: async () => structuredClone(world.discounts) } : null,
    models: async () => MODELS,
  }
  return { shopee, memory, world, settings, run: () => runFlashSales(deps) }
}

const summary = (items: FlashItem[]) => items.map(({ modelId, flashPrice, result, reason }) => ({ modelId, flashPrice, result, reason }))

describe("the hourly flash sale run", () => {
  it("books every slot of the next 36 hours with the four single options, Rp100 off, 1 in stock", async () => {
    const { shopee, memory, run } = setup()
    expect(await run()).toMatchObject({ status: "ok", booked: 5 })
    expect(shopee.sessions.map((s) => s.timeslotId)).toEqual([1, 2, 3, 4, 5])
    for (const session of shopee.sessions) {
      expect([...session.models.values()].map(({ itemId, modelId, price, stock, on }) => [itemId, modelId, price, stock, on])).toEqual([
        [EARPLUG_ITEM, EARPLUG, 87_900, 1, true],
        [MASK_ITEM, APRICOT, 217_900, 1, true],
        [MASK_ITEM, BLUE, 217_900, 1, true],
        [PILLOW_ITEM, PILLOW, 837_900, 1, true],
      ])
    }
    expect(memory.row(1)).toMatchObject({ state: "booked", flashSaleId: 900 })
    expect(memory.row(1).items.every((item) => item.result === "on")).toBe(true)
    expect(memory.runs).toEqual([{ status: "ok", message: null }])
  })

  it("notes each slot before Shopee is asked", async () => {
    const { shopee, run } = setup()
    await run()
    expect(shopee.events.slice(0, 4)).toEqual(["note 1", "create 1", "note 2", "create 2"])
  })

  it("does nothing more on the next run when nothing changed", async () => {
    const { shopee, run } = setup()
    await run()
    shopee.calls.length = 0
    expect(await run()).toMatchObject({ status: "ok", booked: 0, rebooked: 0, switchedOff: 0 })
    expect(shopee.calls.filter((call) => !["slots", "criteria", "list"].includes(call))).toEqual([])
  })

  it("takes the price without the flash sale from the discount, never Shopee's price during its own flash sale", async () => {
    const { shopee, run } = setup({ prices: PRICES.map((p) => (p.modelId === EARPLUG ? { ...p, currentPrice: 87_900 } : p)) })
    await run()
    expect(shopee.sessions[0].models.get(EARPLUG)!.price).toBe(87_900)
  })

  it("leaves alone a slot that was booked in Seller Centre", async () => {
    const { shopee, memory, run } = setup()
    shopee.sessions.push({ flashSaleId: 500, timeslotId: 2, start: SLOTS[1].start, end: SLOTS[1].end, status: 1, type: 1, clicks: 0, reminders: 0, models: new Map() })
    await run()
    expect(shopee.calls).not.toContain("create 2")
    expect(shopee.calls.filter((call) => call.includes("500"))).toEqual([])
    expect(memory.rows.has(2)).toBe(false)
  })

  it("books a slot again once its session was deleted in Seller Centre", async () => {
    const { shopee, run } = setup()
    shopee.sessions.push({ flashSaleId: 500, timeslotId: 2, start: SLOTS[1].start, end: SLOTS[1].end, status: 0, type: 1, clicks: 0, reminders: 0, models: new Map() })
    await run()
    expect(shopee.calls).toContain("create 2")
  })

  it("adopts a session whose answer was lost, instead of making a second one", async () => {
    const { shopee, memory, run } = setup()
    shopee.loseNextCreate = true
    expect(await run()).toMatchObject({ status: "failed", message: "The connection to Shopee failed before the flash sale was complete." })
    expect(memory.row(1)).toMatchObject({ state: "booking", flashSaleId: null })
    expect(await run()).toMatchObject({ status: "ok" })
    expect(shopee.calls.filter((call) => call === "create 1")).toHaveLength(1)
    expect(shopee.sessionIn(1)).toHaveLength(1)
    expect(shopee.sessionIn(1)[0].models.size).toBe(4)
    expect(memory.row(1)).toMatchObject({ state: "booked", flashSaleId: 900 })
  })

  it("keeps the options Shopee took when it refuses one, with Shopee's reason", async () => {
    const { shopee, memory, run } = setup()
    shopee.refuse.set(APRICOT, "already in add on deal")
    await run()
    expect(summary(memory.row(1).items)).toEqual([
      { modelId: EARPLUG, flashPrice: 87_900, result: "on", reason: null },
      { modelId: APRICOT, flashPrice: 217_900, result: "refused", reason: "already in add on deal" },
      { modelId: BLUE, flashPrice: 217_900, result: "on", reason: null },
      { modelId: PILLOW, flashPrice: 837_900, result: "on", reason: null },
    ])
  })

  it("switches off an option that Shopee saved with another price", async () => {
    const { shopee, memory, run } = setup()
    shopee.savedPrice.set(EARPLUG, 87_000)
    await run()
    expect(shopee.sessions[0].models.get(EARPLUG)!.on).toBe(false)
    expect(memory.row(1).items[0]).toMatchObject({ result: "switched_off", reason: "Shopee saved another price or stock, so it was switched off." })
    expect(memory.row(1).items[1].result).toBe("on")
  })

  it("books nothing in a slot where no option may go in, and says why", async () => {
    const { shopee, memory, run } = setup({ prices: PRICES.map((p) => ({ ...p, stock: 0 })) })
    expect(await run()).toMatchObject({ status: "ok", booked: 0 })
    expect(shopee.calls.filter((call) => call.startsWith("create"))).toEqual([])
    expect(memory.row(1)).toMatchObject({ state: "failed", message: "No option could go in." })
    expect(memory.row(1).items.map((item) => item.reason)).toEqual(Array(4).fill("No stock on Shopee."))
  })

  it("records Shopee's refusal of a slot and tries again next hour", async () => {
    const { shopee, memory, run } = setup()
    shopee.sessions.push({ flashSaleId: 500, timeslotId: 99, start: at(1), end: at(2), status: 1, type: 1, clicks: 0, reminders: 0, models: new Map() })
    const create = shopee.flash.create
    shopee.flash.create = async (timeslotId) => {
      if (timeslotId === 3) throw new ShopeeApiError("shop_flash_sale.slot_full", "Shopee API: slot_full - This time slot is full")
      return create(timeslotId)
    }
    expect(await run()).toMatchObject({ status: "ok", booked: 4 })
    expect(memory.row(3)).toMatchObject({ state: "failed", message: "Shopee said: This time slot is full" })
    shopee.flash.create = create
    expect(await run()).toMatchObject({ booked: 1 })
    expect(memory.row(3).state).toBe("booked")
  })

  it("rebooks a session that has not started when a price was lowered, and switches the option off in one that runs", async () => {
    const { shopee, memory, world, run } = setup()
    await run()
    world.now = at(5)
    world.discounts = [promo(1, [[EARPLUG_ITEM, EARPLUG, 79_000]]), ...DISCOUNTS.slice(1)]
    expect(await run()).toMatchObject({ status: "ok", rebooked: 4, switchedOff: 1 })

    // Slot 1 runs: the earplug is switched off, the rest stay on.
    const running = shopee.sessionIn(1)[0]
    expect(running.models.get(EARPLUG)!.on).toBe(false)
    expect(running.models.get(PILLOW)!.on).toBe(true)
    expect(memory.row(1).items[0]).toMatchObject({ result: "switched_off", reason: "Its price without the flash sale changed after booking." })

    // Slot 2 has not started: it is deleted and booked again at the new price.
    expect(shopee.sessions.find((s) => s.flashSaleId === 901)!.status).toBe(0)
    expect(shopee.sessionIn(2)[0].models.get(EARPLUG)!.price).toBe(78_900)
    expect(memory.row(2)).toMatchObject({ state: "booked", flashSaleId: shopee.sessionIn(2)[0].flashSaleId })
  })

  it("switches an option off instead of rebooking when the session starts within 10 minutes", async () => {
    const { shopee, memory, world, run } = setup()
    await run()
    world.now = new Date(SLOTS[0].start.getTime() - 5 * 60_000)
    world.discounts = [promo(1, [[EARPLUG_ITEM, EARPLUG, 79_000]]), ...DISCOUNTS.slice(1)]
    await run()
    expect(shopee.sessionIn(1)[0].flashSaleId).toBe(900)
    expect(shopee.sessionIn(1)[0].models.get(EARPLUG)!.on).toBe(false)
    expect(memory.row(1).items[0].result).toBe("switched_off")
  })

  it("keeps clicks and reminders, and reads once after a session ends how many pieces are left", async () => {
    const { shopee, memory, world, run } = setup()
    await run()
    const first = shopee.sessionIn(1)[0]
    first.clicks = 3
    first.reminders = 2
    first.models.get(EARPLUG)!.stock = 0
    world.now = at(11)
    await run()
    expect(memory.row(1)).toMatchObject({ clicks: 3, reminders: 2 })
    expect(memory.row(1).items.map((item) => item.left)).toEqual([0, 1, 1, 1])
    shopee.calls.length = 0
    world.now = at(12)
    await run()
    expect(shopee.calls).not.toContain("read 900")
  })

  it("asks Shopee nothing while switched off", async () => {
    const { shopee, memory, run } = setup({ settings: DEFAULT_FLASH })
    expect(await run()).toMatchObject({ status: "off" })
    expect(shopee.calls).toEqual([])
    expect(memory.runs).toEqual([{ status: "off", message: null }])
  })

  it("fails without writing anything when Shopee is not connected", async () => {
    const { shopee, memory, world, run } = setup()
    world.connected = false
    expect(await run()).toMatchObject({ status: "failed", message: "Shopee is not connected right now." })
    expect(shopee.calls).toEqual([])
    expect(memory.runs).toEqual([{ status: "failed", message: "Shopee is not connected right now." }])
  })
  it("gives up a slot whose products Shopee refuses as a whole, deletes its empty session, and goes on", async () => {
    const { shopee, memory, run } = setup()
    const add = shopee.flash.add
    shopee.flash.add = async (flashSaleId, items) => {
      if (shopee.sessions.find((s) => s.flashSaleId === flashSaleId)!.timeslotId === 1) {
        throw new ShopeeApiError("shop_flash_sale.item_invalid", "Shopee API: item_invalid - These items cannot join")
      }
      return add(flashSaleId, items)
    }
    expect(await run()).toMatchObject({ status: "ok", booked: 4 })
    expect(memory.row(1)).toMatchObject({ state: "failed", flashSaleId: null, message: "Shopee said: These items cannot join" })
    expect(shopee.sessionIn(1)).toEqual([])
    expect(memory.row(2).state).toBe("booked")
    shopee.flash.add = add
    expect(await run()).toMatchObject({ status: "ok", booked: 1 })
    expect(memory.row(1).state).toBe("booked")
  })

  it("stops booking once switched off during the run, and takes off what it booked", async () => {
    const { shopee, memory, settings, run } = setup()
    const create = shopee.flash.create
    shopee.flash.create = async (timeslotId) => {
      const id = await create(timeslotId)
      settings.enabled = false
      return id
    }
    await run()
    expect(shopee.calls.filter((call) => call.startsWith("create"))).toEqual(["create 1"])
    expect(shopee.sessionIn(1)).toEqual([])
    expect(memory.row(1)).toMatchObject({ state: "removed", message: "Switched off." })
  })

  it("takes off sessions still booked when a run finds the switch off", async () => {
    const { shopee, memory, settings, run } = setup()
    await run()
    settings.enabled = false
    expect(await run()).toMatchObject({ status: "off" })
    expect(shopee.sessions.every((s) => s.status === 0)).toBe(true)
    expect([1, 2, 3, 4, 5].map((id) => memory.row(id).state)).toEqual(Array(5).fill("removed"))
  })

  it("never adopts a Seller Centre session in a slot whose answer was lost", async () => {
    const { shopee, memory, run } = setup()
    shopee.loseNextCreate = true
    await run()
    shopee.sessions[0].status = 0
    const own = new Map([[111, { itemId: 222, modelId: 111, price: 50_000, stock: 5, on: true, reason: null }]])
    shopee.sessions.push({ flashSaleId: 500, timeslotId: 1, start: SLOTS[0].start, end: SLOTS[0].end, status: 1, type: 1, clicks: 0, reminders: 0, models: own })
    await run()
    expect(shopee.calls).not.toContain("add 500")
    expect(memory.row(1)).toMatchObject({ state: "failed", flashSaleId: null, message: "A flash sale made in Seller Centre is in this slot." })
  })

  it("switches off an option that ran out of stock, without rebooking the slot", async () => {
    const { shopee, memory, world, run } = setup()
    await run()
    world.prices = PRICES.map((p) => (p.modelId === PILLOW ? { ...p, stock: 0 } : p))
    shopee.calls.length = 0
    expect(await run()).toMatchObject({ status: "ok", rebooked: 0, switchedOff: 5 })
    expect(shopee.calls.filter((call) => call.startsWith("remove") || call.startsWith("create"))).toEqual([])
    expect(shopee.sessionIn(2)[0].models.get(PILLOW)!.on).toBe(false)
    expect(shopee.sessionIn(2)[0].models.get(EARPLUG)!.on).toBe(true)
    expect(memory.row(2).items[3]).toMatchObject({ result: "switched_off", reason: "No stock on Shopee." })
    expect(await run()).toMatchObject({ rebooked: 0, switchedOff: 0 })
  })

  it("reads no results from a session that was taken off", async () => {
    const { shopee, memory, world, run } = setup()
    await run()
    await memory.store.update(1, { state: "removed", message: "Switched off." }, NOW)
    world.now = at(11)
    shopee.calls.length = 0
    await run()
    expect(shopee.calls).not.toContain("read 900")
  })

  it("asks for slots from the moment it asks, not from when the run began", async () => {
    const { shopee, world, run } = setup()
    const asked: Date[] = []
    const slots = shopee.flash.slots
    shopee.flash.minDiscountPercent = async () => {
      world.now = new Date(world.now.getTime() + 40_000)
      return 5
    }
    shopee.flash.slots = async (from, to) => {
      asked.push(from)
      return slots(from, to)
    }
    await run()
    expect(asked[0].getTime()).toBeGreaterThanOrEqual(NOW.getTime() + 40_000)
  })
})
