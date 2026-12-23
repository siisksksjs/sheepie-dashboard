/** The balances as stored, for the page and for the bills. */
import type { SupabaseClient } from "@supabase/supabase-js"

import { must } from "@/lib/grow/load"
import type { RestockBalanceSnapshotRow, RestockPlanSettingsRow } from "@/lib/types/database.types"

import { pickBalance, type ChosenBalance, type PocketReading } from "./plan-money"

/** The finance pocket as last read, or null before the first reading. */
export async function loadPocket(db: Pick<SupabaseClient, "from">): Promise<PocketReading | null> {
  const row = must(
    await db.from("restock_balance_snapshots").select("*").order("read_at", { ascending: false }).limit(1).maybeSingle()
  ) as RestockBalanceSnapshotRow | null
  return row && {
    amount: Number(row.balance),
    sharePercent: Number(row.share_percent),
    readAt: row.read_at,
    incomeThrough: row.income_through,
    expensesThrough: row.expenses_through,
    isBeforeUpload: row.is_before_upload,
    isBeforeSettings: row.is_before_settings,
    nextSplitOn: row.next_split_on,
    nextSplitAmount: Number(row.next_split_amount),
    cashNow: Number(row.cash_now),
  }
}

/** The balance that the plan uses today. */
export const chosenBalance = (
  { manual_balance: amount, manual_balance_on: on }: Pick<RestockPlanSettingsRow, "manual_balance" | "manual_balance_on">,
  pocket: PocketReading | null,
  today: string,
): ChosenBalance => pickBalance({ today, pocket, manual: amount !== null && on !== null ? { amount: Number(amount), on } : null })
