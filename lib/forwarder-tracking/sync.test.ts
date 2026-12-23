import type { SupabaseClient } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"
import { legsText, whereText, withReceipts } from "@/lib/restock/shipping-legs"

import type { readTracking } from "./client"
import { loadTracking, syncTracking } from "./sync"

type Row = Record<string, unknown>
type Answer = Awaited<ReturnType<typeof readTracking>>

/** 06:10 on 23 December in Jakarta. */
const NOW = new Date("2026-12-22T23:10:00Z")
const FAILED = { found: null, problem: "Antara's tracking did not answer." }

const receipt = (name: string, batch_id = "b1", over: Row = {}): Row => ({
  receipt: name, batch_id, forwarder: "Antara", china_on: null, container_on: null, shipped_on: null, jakarta_on: null, jakarta_warehouse_on: null,
  delivered_on: null, cartons: null, volume_m3: null, boxes: null, checked_at: null, problem: null, asked_at: "2026-12-20T00:00:00Z", ...over,
})
const shipment = (id: string, over: Row = {}): Row => ({
  id, order_date: "2026-12-10", arrival_date: null, restock_status: "in_transit", shipping_mode: "sea", forwarder_received_date: null, china_filled_on: null, notes: "keep", ...over,
})

let tables: Record<string, Row[]>
let answers: Record<string, Answer>
let now: Date
const read = vi.fn<typeof readTracking>()
const connect = (failing: Record<string, string> = {}) => fakeSupabase(tables, { failing })
const sync = (batchId?: string, db: unknown = connect()) => syncTracking({ db: db as SupabaseClient, read, now: () => now }, batchId)
const stored = (name: string) => tables.restock_tracking.find((row) => row.receipt === name)!
const asked = () => read.mock.calls.map(([name]) => name)

beforeEach(() => {
  now = NOW
  tables = { restock_tracking: [receipt("AAAA1111")], inventory_purchase_batches: [shipment("b1"), shipment("b2")] }
  answers = { AAAA1111: { found: { china_on: "2026-12-12" }, problem: null } }
  read.mockReset().mockImplementation(async (name) => answers[name] ?? FAILED)
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("syncTracking", () => {
  it("stores what it read and when, and fills the empty China warehouse date", async () => {
    answers.AAAA1111 = { found: { china_on: "2026-12-12", cartons: 1, volume_m3: 0.06 }, problem: null }
    expect(await sync()).toEqual({ read: 1, failed: 0 })
    expect(read).toHaveBeenCalledExactlyOnceWith("AAAA1111", { from: "2026-12-10", to: "2026-12-23" }, 15_000)
    expect(tables.restock_tracking).toEqual([receipt("AAAA1111", "b1", { china_on: "2026-12-12", cartons: 1, volume_m3: 0.06, checked_at: NOW.toISOString(), asked_at: NOW.toISOString() })])
    // Nothing else of the shipment: no stock, no status.
    expect(tables.inventory_purchase_batches).toEqual([shipment("b1", { forwarder_received_date: "2026-12-12", china_filled_on: "2026-12-12" }), shipment("b2")])
  })

  it("changes only the problem and the time of asking after a failed reading", async () => {
    const before = receipt("AAAA1111", "b1", { china_on: "2026-12-12", checked_at: "2026-12-21T23:10:00Z" })
    tables.restock_tracking = [{ ...before }]
    answers = {}
    expect(await sync()).toEqual({ read: 0, failed: 1 })
    expect(tables.restock_tracking).toEqual([{ ...before, problem: "Antara's tracking did not answer.", asked_at: NOW.toISOString() }])
    expect(vi.mocked(console.error).mock.calls).toEqual([["Forwarder tracking: AAAA1111: Antara's tracking did not answer."]])
  })

  it("does not wipe a known date, takes a new one, and clears the old problem", async () => {
    tables.restock_tracking = [receipt("AAAA1111", "b1", { china_on: "2026-12-12", container_on: "2026-12-14", problem: "Antara's tracking did not answer." })]
    answers.AAAA1111 = { found: { container_on: "2026-12-15" }, problem: null }
    await sync()
    expect(stored("AAAA1111")).toMatchObject({ china_on: "2026-12-12", container_on: "2026-12-15", problem: null })
  })

  it("keeps what a good reading left out as its problem", async () => {
    answers.AAAA1111 = { found: { cartons: 2 }, problem: "Left out a date in the future: Delivered." }
    expect(await sync()).toEqual({ read: 1, failed: 0 })
    expect(stored("AAAA1111")).toMatchObject({ cartons: 2, checked_at: NOW.toISOString(), problem: "Left out a date in the future: Delivered." })
  })

  it("goes on after one that fails, one at a time", async () => {
    tables.restock_tracking = [receipt("AAAA1111"), receipt("BBBB2222", "b2"), receipt("CCCC3333", "b2")]
    answers.CCCC3333 = { found: { china_on: "2026-12-13" }, problem: null }
    let open = 0
    read.mockImplementation(async (name) => {
      expect(++open).toBe(1)
      await Promise.resolve()
      open--
      return answers[name] ?? FAILED
    })
    expect(await sync()).toEqual({ read: 2, failed: 1 })
    expect(asked()).toEqual(["AAAA1111", "BBBB2222", "CCCC3333"])
    // b2 waits for its other receipt.
    expect(tables.inventory_purchase_batches.map((row) => row.forwarder_received_date)).toEqual(["2026-12-12", null])
  })

  it("goes on when one cannot be saved", async () => {
    tables.restock_tracking = [receipt("AAAA1111"), receipt("BBBB2222", "b2")]
    answers.BBBB2222 = answers.AAAA1111
    const [good, bad] = [connect(), connect({ restock_tracking: "boom" })]
    let writes = 0
    const db = { from(table: string) {
      const query = good.from(table)
      const update = query.update.bind(query)
      if (table === "restock_tracking") query.update = (values) => (writes++ === 0 ? bad.from(table).update(values) : update(values))
      return query
    } }
    expect(await sync(undefined, db)).toEqual({ read: 1, failed: 1 })
    expect(stored("BBBB2222").china_on).toBe("2026-12-12")
  })

  it("fills the latest day once every receipt has one", async () => {
    tables.restock_tracking = [receipt("AAAA1111"), receipt("BBBB2222")]
    answers.BBBB2222 = { found: { china_on: "2026-12-15" }, problem: null }
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBe("2026-12-15")
  })

  it("never writes over a date typed by hand, also one typed while it reads", async () => {
    tables.inventory_purchase_batches[0].forwarder_received_date = "2026-12-14"
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBe("2026-12-14")

    tables.inventory_purchase_batches[0].forwarder_received_date = null
    read.mockImplementation(async (name) => {
      tables.inventory_purchase_batches[0].forwarder_received_date = "2026-12-13"
      return answers[name]
    })
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBe("2026-12-13")
  })

  it("fills no day that is before a corrected order date", async () => {
    tables.restock_tracking = [receipt("AAAA1111", "b1", { china_on: "2026-12-09" })]
    answers.AAAA1111 = { found: { cartons: 1 }, problem: null }
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBeNull()
  })

  it("leaves out received shipments and those ordered more than 180 days ago", async () => {
    tables.inventory_purchase_batches = [
      shipment("b1", { restock_status: "arrived", arrival_date: "2026-12-20" }), shipment("b2", { order_date: "2026-06-25" }), shipment("b3", { order_date: "2026-06-26" }),
    ]
    tables.restock_tracking = [receipt("AAAA1111"), receipt("BBBB2222", "b2"), receipt("CCCC3333", "b3")]
    await sync()
    expect(asked()).toEqual(["CCCC3333"])
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBeNull()
  })

  it("reads one shipment when asked for one", async () => {
    tables.restock_tracking = [receipt("AAAA1111"), receipt("BBBB2222", "b2")]
    await sync("b2")
    expect(asked()).toEqual(["BBBB2222"])
  })

  it("stops after 50 seconds, and starts with what was asked for longest ago", async () => {
    const names = ["AAAA1111", "BBBB2222", "CCCC3333", "DDDD4444", "EEEE5555"]
    tables.restock_tracking = names.map((name, i) => receipt(name, "b1", { asked_at: i === 4 ? "1970-01-01T00:00:00+00:00" : `2026-12-2${2 - (i % 2)}T0${i}:00:00Z` }))
    read.mockImplementation(async (_, __, limit) => {
      now = new Date(now.getTime() + limit)
      return FAILED
    })
    expect(await sync()).toEqual({ read: 0, failed: 5 })
    expect(read.mock.calls.map(([name, , limit]) => [name, limit])).toEqual([["EEEE5555", 15_000], ["BBBB2222", 15_000], ["DDDD4444", 15_000], ["AAAA1111", 5_000]])
    expect(stored("CCCC3333").problem).toBeNull()
  })

  it("reads every receipt in time, also after some that never answer", async () => {
    const silent = ["AAAA1111", "BBBB2222", "CCCC3333", "DDDD4444"]
    tables.restock_tracking = [...silent, "EEEE5555"].map((name) => receipt(name))
    read.mockImplementation(async (name, _, limit) => {
      if (name === "EEEE5555") return { found: { china_on: "2026-12-12" }, problem: null }
      now = new Date(now.getTime() + limit)
      return FAILED
    })
    await sync()
    expect(stored("EEEE5555").checked_at).toBeNull()
    now = new Date("2026-12-23T23:10:00Z")
    await sync()
    expect(stored("EEEE5555").china_on).toBe("2026-12-12")
  })

  it("does not fill a cleared date again until a reading is good", async () => {
    tables.restock_tracking = [receipt("AAAA1111", "b1", { china_on: "2026-12-12", checked_at: "2026-12-21T23:10:00Z" })]
    const { AAAA1111 } = answers
    answers = {}
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBeNull()
    answers = { AAAA1111 }
    await sync()
    expect(tables.inventory_purchase_batches[0].forwarder_received_date).toBe("2026-12-12")
  })

  it("writes nothing to a number that was moved to another shipment while it was read", async () => {
    read.mockImplementation(async (name) => {
      stored(name).batch_id = "b2"
      return answers[name]
    })
    await sync()
    expect(stored("AAAA1111")).toEqual(receipt("AAAA1111", "b2"))
    expect(tables.inventory_purchase_batches).toEqual([shipment("b1"), shipment("b2")])
  })

  it.each([null, "2026-12-21T23:10:00Z"])("does not put a late failure over a good reading that came meanwhile (%s)", async (checked_at) => {
    tables.restock_tracking = [receipt("AAAA1111", "b1", { checked_at })]
    const good = { china_on: "2026-12-12", checked_at: "2026-12-22T23:10:04Z", problem: null }
    read.mockImplementation(async (name) => {
      Object.assign(stored(name), good)
      return FAILED
    })
    await sync()
    expect(stored("AAAA1111")).toMatchObject(good)
  })

  it("has nothing to do without receipts, and fails loudly without its table", async () => {
    tables.restock_tracking = []
    expect(await sync()).toEqual({ read: 0, failed: 0 })
    await expect(sync(undefined, connect({ restock_tracking: "no table" }))).rejects.toThrow("no table")
    expect(read).not.toHaveBeenCalled()
  })
})

describe("the China warehouse date with receipts added one at a time", () => {
  const batch = () => tables.inventory_purchase_batches[0]
  const dates = () => [batch().forwarder_received_date, batch().china_filled_on]
  const page = () => {
    const shown = withReceipts(batch() as never, tables.restock_tracking as never)
    return [whereText(shown, "2026-12-23"), legsText(shown, "2026-12-23")]
  }
  const add = async (name: string, answer: Answer = FAILED) => {
    tables.restock_tracking.push(receipt(name))
    answers[name] = answer
    await sync("b1")
  }
  const inChina = (china_on: string): Answer => ({ found: { china_on }, problem: null })
  const remove = (name: string) => { tables.restock_tracking = tables.restock_tracking.filter((row) => row.receipt !== name) }

  beforeEach(async () => {
    tables.restock_tracking = []
    tables.inventory_purchase_batches = [shipment("b1", { order_date: "2026-12-02" })]
    await add("AAAA1111", inChina("2026-12-12"))
    expect(dates()).toEqual(["2026-12-12", "2026-12-12"])
  })

  it.each<[string, Answer]>([["not known yet", FAILED], ["known, in no warehouse yet", { found: { cartons: 1 }, problem: null }]])(
    "waits for the second, %s, and then takes its day", async (_, nowhere) => {
      await add("BBBB2222", nowhere)
      expect(dates()).toEqual([null, null])
      expect(page()).toEqual(["With the seller for 21 days", "With the seller for 21 days"])

      answers.BBBB2222 = inChina("2026-12-19")
      await sync()
      expect(dates()).toEqual(["2026-12-19", "2026-12-19"])
      expect(page()).toEqual(["At China warehouse since Dec 19", "Seller 17 days · on the way for 4 days"])
    })

  it("moves on to a second one that is in China already", async () => {
    await add("BBBB2222", inChina("2026-12-19"))
    expect(dates()).toEqual(["2026-12-19", "2026-12-19"])
  })

  it("lets the right number correct what a wrong one filled", async () => {
    remove("AAAA1111")
    await sync()
    expect(dates()).toEqual(["2026-12-12", "2026-12-12"])
    // Only a failed reading so far: the date stays stored, and does not count.
    await add("BBBB2222")
    expect(dates()).toEqual(["2026-12-12", "2026-12-12"])
    expect(page()).toEqual(["With the seller for 21 days", "With the seller for 21 days"])

    answers.BBBB2222 = inChina("2026-12-19")
    await sync()
    expect(dates()).toEqual(["2026-12-19", "2026-12-19"])
  })

  it("never touches a date typed in between, also when it is the same day", async () => {
    for (const typed of ["2026-12-14", "2026-12-12"]) {
      Object.assign(batch(), { forwarder_received_date: typed, china_filled_on: null })
      await add("BBBB2222")
      expect(dates()).toEqual([typed, null])
      answers.BBBB2222 = inChina("2026-12-19")
      await sync()
      expect(dates()).toEqual([typed, null])
      remove("BBBB2222")
    }
  })

  it("leaves a date alone that is typed while it reads", async () => {
    read.mockImplementation(async (name) => {
      Object.assign(batch(), { forwarder_received_date: "2026-12-12", china_filled_on: null })
      return answers[name]
    })
    await add("BBBB2222", inChina("2026-12-19"))
    expect(dates()).toEqual(["2026-12-12", null])
  })

  it("keeps the old day when the new one does not fit the dates of the shipment", async () => {
    batch().order_date = "2026-12-20"
    await add("BBBB2222", inChina("2026-12-19"))
    expect(dates()).toEqual(["2026-12-12", "2026-12-12"])
  })
})

describe("loadTracking", () => {
  const answering = (error: { message: string; code?: string }) =>
    ({ from: () => ({ select: () => ({ order: () => ({ range: async () => ({ data: null, error }) }) }) }) }) as unknown as SupabaseClient

  it("gives every receipt", async () => {
    expect(await loadTracking(connect() as unknown as SupabaseClient)).toEqual(tables.restock_tracking)
  })

  it.each(["PGRST205", "42P01"])("gives nothing while the table is not there yet (%s)", async (code) => {
    expect(await loadTracking(answering({ code, message: "Could not find the table 'public.restock_tracking' in the schema cache" }))).toBeUndefined()
  })

  it.each([{ message: "timeout" }, { message: "permission denied", code: "42501" }])("fails when it could not be read: $message", async (error) => {
    await expect(loadTracking(answering(error))).rejects.toThrow(error.message)
  })
})
