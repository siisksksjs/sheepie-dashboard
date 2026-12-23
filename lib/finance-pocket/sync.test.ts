import type { SupabaseClient } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fakeSupabase } from "@/lib/grow/test-helpers"

import type { FinancePocket } from "./client"
import { syncFinancePocket } from "./sync"

type Row = Record<string, unknown>

/** 23 December 2026 in UTC, already the 24th in Jakarta. */
const NOW = new Date("2026-12-23T23:00:00Z")
const INVENTORY = "2026-12-21|Sheepie - Inventory"

const bill = (values: Row = {}): Row => ({
  id: "p1", kind: "supplier", amount: 20_000_000, due_on: "2026-12-21", paid_on: "2026-12-21",
  in_balance_at: null, expense_ref: null, pocket_tick: null, is_estimate: false, is_disputed: false, ...values,
})
const expense = (total: number, ref = INVENTORY) => ({ ref, date: ref.split("|")[0], total })

const DECEMBER = { from: "2026-12-01", to: "2026-12-23" }
const NOT_SAVED = "The finance pocket was read, but not everything could be saved. Try again."

let tables: Record<string, Row[]>
let pocket: FinancePocket
const readPocket = vi.fn(async () => pocket)
const connect = (failing: Record<string, string> = {}) => fakeSupabase(tables, { failing })
const sync = (db: unknown = connect(), now = NOW) =>
  syncFinancePocket({ db: db as SupabaseClient, client: { read: readPocket }, now: () => now })

/** Runs `change` just before the first update of a bill. A returned message makes that update fail. */
function beforeUpdate(change: () => string | void) {
  const db = connect()
  let done = false
  return {
    from(table: string) {
      const query = db.from(table)
      if (table !== "restock_payments") return query
      const update = query.update.bind(query)
      query.update = (values) => {
        if (done) return update(values)
        done = true
        const failure = change()
        return failure ? connect({ restock_payments: failure }).from(table).update(values) : update(values)
      }
      return query
    },
  }
}

beforeEach(() => {
  readPocket.mockReset().mockImplementation(async () => pocket)
  tables = { restock_payments: [bill()], restock_balance_snapshots: [] }
  pocket = {
    balance: -8_400_000, sharePercent: 40, updatedAt: "2026-12-23T02:15:30.120Z",
    incomeThrough: "2026-12-21", expensesThrough: "2026-12-23",
    nextSplitOn: "2027-01-01", nextSplitAmount: 10_000_000, cashNow: 30_000_000,
    expenses: [expense(20_000_000)], isBeforeUpload: false, isBeforeSettings: false, covered: [DECEMBER, { from: "2026-11-01", to: "2026-11-30" }],
  }
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => vi.restoreAllMocks())

describe("syncFinancePocket", () => {
  it("stores one reading and marks the bill finance already took off", async () => {
    expect(await sync()).toEqual({ matched: 1 })

    expect(readPocket).toHaveBeenCalledExactlyOnceWith("2026-12-24")
    expect(tables.restock_balance_snapshots).toEqual([{
      id: "new-1", read_at: NOW.toISOString(), source_updated_at: "2026-12-23T02:15:30.120Z", balance: -8_400_000,
      income_through: "2026-12-21", expenses_through: "2026-12-23", share_percent: 40,
      next_split_on: "2027-01-01", next_split_amount: 10_000_000, cash_now: 30_000_000, is_before_upload: false, is_before_settings: false,
    }])
    expect(tables.restock_payments).toEqual([bill({ expense_ref: INVENTORY })])
  })

  it("matches neither bill of a day that mixes two", async () => {
    tables.restock_payments.push(bill({ id: "p2", amount: 2_700_000 }))
    pocket.expenses = [expense(20_000_000 + 2_700_000)]
    expect(await sync()).toEqual({ matched: 0 })
    expect(tables.restock_payments.every((row) => row.expense_ref === null)).toBe(true)
    expect(tables.restock_balance_snapshots).toHaveLength(1)
  })

  it("matches nothing new while finance's settings are newer than the balance, and keeps what still holds", async () => {
    tables.restock_payments = [bill({ expense_ref: INVENTORY }), bill({ id: "p2", amount: 50_000 }), bill({ id: "p3", amount: 70_000, expense_ref: "2026-12-20|Shipping Cost" })]
    pocket.expenses.push(expense(50_000, "2026-12-21|Shipping Cost"))
    pocket.isBeforeSettings = true
    expect(await sync()).toEqual({ matched: 0 })
    // The third one's expense is gone, so taking it off again is the safe side.
    expect(tables.restock_payments.map((row) => row.expense_ref)).toEqual([INVENTORY, null, null])
    // The page says why.
    expect(tables.restock_balance_snapshots[0].is_before_settings).toBe(true)
    pocket.isBeforeSettings = false
    expect(await sync()).toEqual({ matched: 1 })
  })

  it("leaves unpaid bills", async () => {
    tables.restock_payments = [bill({ paid_on: null })]
    expect(await sync()).toEqual({ matched: 0 })
  })

  it("never clears a second bill with an expense that is taken", async () => {
    await sync()
    tables.restock_payments.push(bill({ id: "p2", paid_on: "2026-12-24" }))
    expect(await sync()).toEqual({ matched: 0 })
    expect(tables.restock_payments[1]).toMatchObject({ expense_ref: null })
  })

  it("does not touch or follow the marks of the typed balance", async () => {
    tables.restock_payments = [bill({ in_balance_at: "2026-12-23T05:00:00Z" })]
    expect(await sync()).toEqual({ matched: 1 })
    expect(tables.restock_payments).toEqual([bill({ in_balance_at: "2026-12-23T05:00:00Z", expense_ref: INVENTORY })])
  })

  it("run twice in one minute stores a second reading and marks nothing again", async () => {
    await sync()
    const marked = structuredClone(tables.restock_payments)
    expect(await sync(connect(), new Date(NOW.getTime() + 20_000))).toEqual({ matched: 0 })
    expect(tables.restock_payments).toEqual(marked)
    expect(tables.restock_balance_snapshots).toHaveLength(2)
  })

  it("writes nothing when the pocket cannot be read", async () => {
    readPocket.mockRejectedValueOnce(new Error("The finance pocket answered with 429"))
    await expect(sync()).rejects.toThrow("The finance pocket answered with 429")
    expect(tables).toEqual({ restock_payments: [bill()], restock_balance_snapshots: [] })
  })

  it("writes nothing when the bills cannot be read", async () => {
    await expect(sync(connect({ restock_payments: "boom" }))).rejects.toThrow(NOT_SAVED)
    expect(tables.restock_balance_snapshots).toEqual([])
  })

  it("marks nothing when the reading was not stored", async () => {
    await expect(sync(connect({ restock_balance_snapshots: "boom" }))).rejects.toThrow(NOT_SAVED)
    expect(tables.restock_payments).toEqual([bill()])
  })

  it("marks on the next run what failed after the reading was stored", async () => {
    await expect(sync(beforeUpdate(() => "boom"))).rejects.toThrow(NOT_SAVED)
    expect(tables.restock_balance_snapshots).toHaveLength(1)
    expect(tables.restock_payments).toEqual([bill()])

    expect(await sync()).toEqual({ matched: 1 })
    expect(tables.restock_payments[0].expense_ref).toBe(INVENTORY)
  })

  it.each([
    ["another amount", { amount: 30_000_000 }],
    ["another paid date", { paid_on: "2026-12-22" }],
    ["no paid date", { paid_on: null }],
    ["the owner's word", { pocket_tick: false }],
    ["an expense", { expense_ref: "2026-12-22|Shipping Cost" }],
    ["a dispute", { is_disputed: true }],
    ["an estimate's mark", { is_estimate: true }],
  ])("does not mark a bill that got %s meanwhile", async (_, change) => {
    // Another row, since the fake hands out the rows themselves.
    expect(await sync(beforeUpdate(() => { tables.restock_payments[0] = bill(change) }))).toEqual({ matched: 0 })
    expect(tables.restock_payments).toEqual([bill(change)])
  })

  it("logs what the database said without its key", async () => {
    await expect(sync(connect({ restock_payments: "bad header Bearer eyJhbGciOi.abc-1 or sb_secret_x1" }))).rejects.toThrow(NOT_SAVED)
    expect(console.error).toHaveBeenCalledExactlyOnceWith("Finance pocket sync: bad header [hidden] or [hidden]")
  })
})

describe("a later run, after finance changed the expense", () => {
  const SHIPPING = "2026-12-21|Shipping Cost"
  const freight = (values: Row = {}) => bill({ kind: "freight", amount: 2_520_000, ...values })
  const refs = () => Object.fromEntries(tables.restock_payments.map((row) => [row.id, row.expense_ref]))
  const later = new Date(NOW.getTime() + 86_400_000)

  /** p1 is matched. Then finance has `expenses`, while p2, of the same amount, is paid but not entered there yet. */
  async function twoRuns(expenses: FinancePocket["expenses"], change: Partial<FinancePocket> = {}) {
    tables.restock_payments = [freight()]
    pocket.expenses = [expense(2_520_000, SHIPPING)]
    expect(await sync()).toEqual({ matched: 1 })
    expect(refs()).toEqual({ p1: SHIPPING })
    tables.restock_payments.push(freight({ id: "p2", paid_on: "2026-12-26" }))
    Object.assign(pocket, { expenses }, change)
    return sync(connect(), later)
  }

  it("gives an expense with a corrected date to neither of two bills", async () => {
    await twoRuns([expense(2_520_000, "2026-12-22|Shipping Cost")])
    expect(refs()).toEqual({ p1: null, p2: null })
  })

  it("finds the bill again under the corrected account: the same amount on the same day", async () => {
    await twoRuns([expense(2_520_000, "2026-12-21|Cost of Goods Sold")])
    expect(refs()).toEqual({ p1: "2026-12-21|Cost of Goods Sold", p2: null })
  })

  it("finds a bill again under the corrected date when it is the only one", async () => {
    tables.restock_payments = [freight({ expense_ref: SHIPPING })]
    pocket.expenses = [expense(2_520_000, "2026-12-22|Shipping Cost")]
    expect(await sync()).toEqual({ matched: 1 })
    expect(refs()).toEqual({ p1: "2026-12-22|Shipping Cost" })
  })

  it("takes a match back when the expense is deleted, or moved to a group that is not Restock", async () => {
    expect(await twoRuns([])).toEqual({ matched: 0 })
    expect(refs()).toEqual({ p1: null, p2: null })
    expect(tables.restock_balance_snapshots).toHaveLength(2)
  })

  it("takes a match back when the total is over 1% lower, and gives it to the bill it now is", async () => {
    tables.restock_payments = [freight({ expense_ref: SHIPPING }), freight({ id: "p2", amount: 2_200_000 })]
    pocket.expenses = [expense(2_200_000, SHIPPING)]
    expect(await sync()).toEqual({ matched: 1 })
    expect(refs()).toEqual({ p1: null, p2: SHIPPING })
  })

  it("keeps a match whose total is higher or barely lower", async () => {
    for (const total of [5_000_000, 2_500_000]) {
      await twoRuns([expense(total, SHIPPING)])
      expect(refs()).toEqual({ p1: SHIPPING, p2: null })
    }
  })

  it("leaves a match alone in a month that was not read, or whose file the balance does not contain", async () => {
    tables.restock_balance_snapshots = []
    await twoRuns([], { covered: [{ from: "2027-01-01", to: "2027-01-31" }, { from: "2026-11-01", to: "2026-11-30" }], isBeforeUpload: true })
    expect(refs()).toEqual({ p1: SHIPPING, p2: null })
  })

  it("follows the owner's word and never writes it", async () => {
    tables.restock_payments = [
      freight({ expense_ref: SHIPPING, pocket_tick: false }),
      freight({ id: "p2", amount: 1_000_000, pocket_tick: true }),
      freight({ id: "p3", amount: 2_000_000, pocket_tick: true, expense_ref: "2026-12-20|Shipping Cost" }),
    ]
    pocket.expenses = [expense(2_520_000, SHIPPING), expense(1_000_000, "2026-12-22|Shipping Cost"), expense(2_000_000, "2026-12-20|Shipping Cost")]
    for (let run = 0; run < 2; run++) {
      expect(await sync()).toEqual({ matched: 0 })
      expect(refs()).toEqual({ p1: null, p2: null, p3: "2026-12-20|Shipping Cost" })
      expect(tables.restock_payments.map((row) => row.pocket_tick)).toEqual([false, true, true])
    }
  })

  it("takes back also a match of a bill paid long ago", async () => {
    tables.restock_payments = [freight({ paid_on: "2026-01-05", expense_ref: SHIPPING }), freight({ id: "p2" })]
    pocket.expenses = [expense(2_520_000, SHIPPING)]
    await sync()
    expect(refs()).toEqual({ p1: null, p2: SHIPPING })
  })

  it("looks again at a bill that changed before its match was taken back", async () => {
    tables.restock_payments = [freight({ expense_ref: SHIPPING })]
    pocket.expenses = [expense(2_200_000, SHIPPING)]
    // He corrects the amount to what finance has, so the match is right after all.
    const corrected = freight({ amount: 2_200_000, expense_ref: SHIPPING })
    expect(await sync(beforeUpdate(() => { tables.restock_payments[0] = corrected }))).toEqual({ matched: 0 })
    expect(tables.restock_payments).toEqual([corrected])
  })

  it("stores no higher balance while a match could not be taken back", async () => {
    tables.restock_payments = [freight({ expense_ref: SHIPPING })]
    pocket.expenses = []
    await expect(sync(beforeUpdate(() => "boom"))).rejects.toThrow(NOT_SAVED)
    expect(tables.restock_balance_snapshots).toEqual([])
    expect(refs()).toEqual({ p1: SHIPPING })
  })

  it("comes to the same with two runs at once", async () => {
    tables.restock_payments = [freight({ expense_ref: SHIPPING }), freight({ id: "p2", amount: 2_200_000 })]
    pocket.expenses = [expense(2_200_000, SHIPPING), expense(2_520_000, "2026-12-22|Shipping Cost")]
    const results = await Promise.all([sync(), sync()])
    expect(results.map(({ matched }) => matched).reduce((sum, n) => sum + n)).toBe(2)
    expect(refs()).toEqual({ p1: "2026-12-22|Shipping Cost", p2: SHIPPING })
    expect(tables.restock_balance_snapshots).toHaveLength(2)
  })
})

describe("how far expenses reach while a file is newer than the pocket", () => {
  const last = (values: Row = {}) => ({
    read_at: "2026-12-22T23:00:00Z", source_updated_at: "2026-12-22T02:00:00+00:00", expenses_through: "2026-12-22", ...values,
  })
  async function through(expensesThrough: string | null, snapshots: Row[], isBeforeUpload = true) {
    tables.restock_balance_snapshots = snapshots
    Object.assign(pocket, { expensesThrough, isBeforeUpload })
    await sync()
    return tables.restock_balance_snapshots.at(-1)!.expenses_through
  }

  it("is the later of the files it contains and the last stored reading", async () => {
    expect(await through("2026-11-30", [last()])).toBe("2026-12-22")
    expect(await through(null, [last()])).toBe("2026-12-22")
    expect(await through("2026-12-23", [last()])).toBe("2026-12-23")
    expect(await through("2026-11-30", [])).toBe("2026-11-30")
  })

  it("uses only the newest reading, and only of the same pocket or an older one", async () => {
    expect(await through("2026-11-30", [last({ expenses_through: "2026-12-20" }), last({ read_at: "2026-12-20T23:00:00Z" })])).toBe("2026-12-20")
    expect(await through("2026-11-30", [last({ source_updated_at: pocket.updatedAt })])).toBe("2026-12-22")
    expect(await through("2026-11-30", [last({ source_updated_at: "2026-12-23T02:15:31+00:00" })])).toBe("2026-11-30")
  })

  it("is stored with whether a file was newer, for the page to say", async () => {
    await through("2026-12-23", [])
    expect(tables.restock_balance_snapshots[0].is_before_upload).toBe(true)
  })

  it("is what the files say when none is newer", async () => {
    expect(await through("2026-12-20", [last()], false)).toBe("2026-12-20")
  })

  it("rejects the reading, and changes nothing, when it is not known", async () => {
    tables.restock_payments = [bill({ expense_ref: "2026-12-20|Shipping Cost" })]
    await expect(through(null, [])).rejects.toThrow(
      "The finance pocket is from before the last upload. Open finance's page once, then try again."
    )
    expect(tables).toEqual({ restock_payments: [bill({ expense_ref: "2026-12-20|Shipping Cost" })], restock_balance_snapshots: [] })
  })
})
