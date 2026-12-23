import type { SupabaseClient } from "@supabase/supabase-js"

import { jakartaDate } from "@/lib/grow/dates"
import { must } from "@/lib/grow/load"
import { goneMatches, matchPayments } from "@/lib/restock/plan-money"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import type { RestockBalanceSnapshotRow, RestockPaymentRow } from "@/lib/types/database.types"

import type { FinancePocket } from "./client"

const NOT_SAVED = "The finance pocket was read, but not everything could be saved. Try again."
const BEFORE_UPLOAD = "The finance pocket is from before the last upload. Open finance's page once, then try again."
/** How often a match is looked at again because its bill changed meanwhile. */
const ROUNDS = 3

/** What the database said goes to the log, without a key it may quote. */
async function plainly<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (problem) {
    const said = problem instanceof Error ? problem.message : "Unknown error"
    console.error(`Finance pocket sync: ${said.replace(/(Bearer\s+|eyJ|sb_secret_)[^\s"',]+/g, "[hidden]")}`)
    throw new Error(NOT_SAVED)
  }
}

async function loadPaidBills(db: SupabaseClient) {
  const rows = must(
    await fetchAllRows<RestockPaymentRow>(() => db.from("restock_payments").select("*").not("paid_on", "is", null).order("id"))
  )
  return rows.map((row) => ({
    row, id: row.id, amount: Number(row.amount), paidOn: row.paid_on, expenseRef: row.expense_ref, pocketTick: row.pocket_tick,
  }))
}

/** Gives a bill its expense or takes it back, unless the bill changed since it was read. Returns the number changed. */
async function setExpense(db: SupabaseClient, row: RestockPaymentRow, expenseRef: string | null): Promise<number> {
  let query = db
    .from("restock_payments")
    .update({ expense_ref: expenseRef })
    .eq("id", row.id)
    .eq("amount", row.amount)
    .eq("paid_on", row.paid_on)
    .eq("is_estimate", row.is_estimate)
    .eq("is_disputed", row.is_disputed)
  query = row.expense_ref === null ? query.is("expense_ref", null) : query.eq("expense_ref", row.expense_ref)
  query = row.pocket_tick === null ? query.is("pocket_tick", null) : query.eq("pocket_tick", row.pocket_tick)
  return (must(await query.select()) as unknown[]).length
}

/** Takes back the matches that no longer hold, and returns the bills as they are after it. */
async function clearGone(db: SupabaseClient, pocket: FinancePocket) {
  for (let round = 0; round < ROUNDS; round++) {
    const bills = await loadPaidBills(db)
    const gone = goneMatches(bills, pocket.expenses, pocket.covered)
    if (gone.length === 0) return bills
    for (const { row } of gone) await setExpense(db, row, null)
  }
  throw new Error("The bills kept changing")
}

/**
 * How far the expenses in the balance reach. Finance keeps no earlier upload of a file, so while one is newer than the
 * balance, the last stored reading may know more.
 */
async function expensesReach(db: SupabaseClient, pocket: FinancePocket): Promise<string | null> {
  const own = pocket.expensesThrough
  if (!pocket.isBeforeUpload) return own
  const last = must(
    await db.from("restock_balance_snapshots").select("*").order("read_at", { ascending: false }).limit(1).maybeSingle()
  ) as RestockBalanceSnapshotRow | null
  if (!last || Date.parse(last.source_updated_at) > Date.parse(pocket.updatedAt)) return own
  return own === null || last.expenses_through > own ? last.expenses_through : own
}

/**
 * Stores one reading of the finance pocket, and keeps each paid bill's `expense_ref` in step with it. Old matches are
 * taken back before the reading is stored and new ones made after. So if it stops halfway, a bill is taken off twice,
 * never not at all, and the next run puts it right.
 */
export async function syncFinancePocket(deps: {
  db: SupabaseClient; client: { read(today: string): Promise<FinancePocket> }; now: () => Date
}): Promise<{ matched: number }> {
  const { db, client } = deps
  const now = deps.now()
  const pocket = await client.read(jakartaDate(now))
  const expensesThrough = await plainly(() => expensesReach(db, pocket))
  if (expensesThrough === null) throw new Error(BEFORE_UPLOAD)

  return plainly(async () => {
    const bills = await clearGone(db, pocket)

    const snapshot: Omit<RestockBalanceSnapshotRow, "id"> = {
      read_at: now.toISOString(),
      source_updated_at: pocket.updatedAt,
      balance: pocket.balance,
      income_through: pocket.incomeThrough,
      expenses_through: expensesThrough,
      share_percent: pocket.sharePercent,
      next_split_on: pocket.nextSplitOn,
      next_split_amount: pocket.nextSplitAmount,
      cash_now: pocket.cashNow,
      is_before_upload: pocket.isBeforeUpload,
      is_before_settings: pocket.isBeforeSettings,
    }
    must(await db.from("restock_balance_snapshots").insert(snapshot).select())

    const rowOf = new Map(bills.map(({ id, row }) => [id, row]))
    let matched = 0
    // An expense may be of an account that the balance does not contain yet. The page says so: see `pocketNotice`.
    const found = pocket.isBeforeSettings ? [] : matchPayments(bills, pocket.expenses)
    for (const { paymentId, expenseRef } of found) {
      matched += await setExpense(db, rowOf.get(paymentId)!, expenseRef)
    }
    return { matched }
  })
}
