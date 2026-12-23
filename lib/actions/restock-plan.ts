"use server"

/** The restock page's saves. Signed-in users may only read these tables, so the service client writes. */
import type { SupabaseClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"

import { createFinancePocketClient, isFinancePocketConnected } from "@/lib/finance-pocket/client"
import { plainError } from "@/lib/finance-pocket/plain-error"
import { syncFinancePocket } from "@/lib/finance-pocket/sync"
import { readTracking } from "@/lib/forwarder-tracking/client"
import { followedSince, syncTracking } from "@/lib/forwarder-tracking/sync"
import { jakartaDate } from "@/lib/grow/dates"
import { must } from "@/lib/grow/load"
import { goodsText } from "@/lib/restock/bill-rows"
import { parseRates, ratesProblem, sameName, type RateChange, type RateInput } from "@/lib/restock/freight-rates"
import { firstBoxError, readPackedBoxes, type PackedBoxesInput } from "@/lib/restock/packed-boxes"
import { billAmounts, goodsProducts, restAfter, toFreightRate, withForwarder } from "@/lib/restock/plan-bills"
import {
  parseBalance,
  parseClosure,
  parseFreightSettings,
  parseInBalance,
  parsePayment,
  parsePlanProduct,
  parsePlanSettings,
  type ClosureInput,
  type FreightSettingsInput,
  type Parsed,
  type PaymentInput,
  type PlanProductInput,
  type PlanSettingsInput,
} from "@/lib/restock/plan-forms"
import {
  inBalanceSince, loadCosts, loadGoods, namesOf, recalculateFreight, restBill, tryExpectedFreight, tryNames,
} from "@/lib/restock/plan-payments"
import { dayText, restNote, restQuestion } from "@/lib/restock/plan-text"
import { parseReceipt } from "@/lib/restock/tracking"
import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import type { RestockFreightRateRow, RestockPaymentRow, RestockPlanSettingsRow } from "@/lib/types/database.types"

type SaveResult = { success: boolean; error?: string }

const FAILED = "That could not be saved. Refresh the page and try again."
const ESTIMATES_FAILED = "This was saved, but the freight estimates under Bills were not updated. Press save again."
const SOME_PRICES = "Some prices may have been saved. Press save again."
const PAYMENT_CHANGED = "This bill was changed meanwhile. Check it and save again."
const HAS_BILL = 'That shipment already has this bill. Change that one, or put a further amount under "Add a bill".'
const REST_LEFT = "That could not be saved, but the rest may be listed under Bills already. Refresh the page and check both."
const JUST_SET_UP = "This product has just been set up. Refresh the page."
const PAYMENT_GONE = "That bill is gone. Refresh the page."
const FINANCE_NOT_CONNECTED = "The finance balance is not connected yet."
const FINANCE_FAILED = "The finance balance could not be read. Try again in a few minutes."
const SHIPMENT_GONE = "That shipment is gone. Refresh the page."
const RECEIPT_ERROR = "Type the receipt number: 6 to 16 letters and numbers."
/** Between two checks by hand of one shipment. */
const CHECK_AGAIN_MS = 60_000

/** Signed in, then the form is right, then the write. `write` returns a message when it cannot be done. */
async function save<T>(
  parse: () => Parsed<T> | Promise<Parsed<T>>,
  write: (db: SupabaseClient, value: T) => Promise<string | void>,
): Promise<SaveResult> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) return { success: false, error: "Sign in again to continue." }

    const parsed = await parse()
    if (parsed.error !== undefined) return { success: false, error: parsed.error }

    try {
      const error = await write(createServiceClient(), parsed.value)
      return error ? { success: false, error } : { success: true }
    } finally {
      // Also after a failure: part of it may have been saved.
      revalidatePath("/restock")
    }
  } catch (problem) {
    console.error("Error saving the restock plan:", problem instanceof Error ? problem.message : problem)
    return { success: false, error: FAILED }
  }
}

const parseId = (id: unknown): Parsed<string> =>
  typeof id === "string" && id.trim() !== "" ? { value: id } : { error: "That item could not be found." }

/** The rows a write returned; a write that matched nothing saved nothing. */
const found = (result: { data: unknown; error: { message: string } | null }) => (must(result) as unknown[]).length > 0

async function freightTable(db: SupabaseClient) {
  const rows = must(await db.from("restock_freight_rates").select("*")) as RestockFreightRateRow[]
  const products = must(await db.from("restock_plan_products").select("sku, freight_category")) as { freight_category: string | null }[]
  const categories = products.map((product) => product.freight_category)
  return { rows, rates: rows.map(toFreightRate), categories }
}

/** Every category there is, for its spelling. */
const knownCategories = ({ rates, categories }: Awaited<ReturnType<typeof freightTable>>) =>
  [...rates.map((rate) => rate.category), ...categories.flatMap((category) => category ?? [])]

/** The last step of a save that changes what freight costs. Pressing save again repeats it. */
async function updateEstimates(db: SupabaseClient): Promise<string | void> {
  try {
    await recalculateFreight(db)
  } catch (problem) {
    console.error("Error updating the freight estimates:", problem instanceof Error ? problem.message : problem)
    return ESTIMATES_FAILED
  }
}

export async function saveManualBalance(amount: number | string): Promise<SaveResult> {
  return save(
    () => parseBalance(amount),
    async (db, balance) => {
      const now = new Date()
      const today = jakartaDate(now)
      // The balance first: marking payments against the old one would overstate the money.
      const saved = found(
        await db
          .from("restock_plan_settings")
          .update({ manual_balance: balance, manual_balance_on: today })
          .eq("id", true)
          .select(),
      )
      if (!saved) return FAILED
      must(
        await db
          .from("restock_payments")
          .update({ in_balance_at: now.toISOString() })
          .lte("paid_on", today)
          .is("in_balance_at", null)
          .select(),
      )
    },
  )
}

export async function savePlanSettings(input: PlanSettingsInput): Promise<SaveResult> {
  return save(
    () => parsePlanSettings(input),
    async (db, row) => {
      if (!found(await db.from("restock_plan_settings").update(row).eq("id", true).select())) return FAILED
    },
  )
}

/** Whether a product's row says just this already: the same form, saved once more. */
async function holds(db: SupabaseClient, row: { sku: string }): Promise<boolean> {
  const old = must(await db.from("restock_plan_products").select("*").eq("sku", row.sku).maybeSingle()) as Record<string, unknown> | null
  return old !== null && Object.entries(row).every(([column, value]) =>
    typeof value === "number" && old[column] !== null ? Number(old[column]) === value : old[column] === value)
}

export async function savePlanProduct(input: PlanProductInput): Promise<SaveResult> {
  return save(
    () => parsePlanProduct(input),
    async (db, parsed) => {
      const { freight_category: category } = parsed
      const row = { ...parsed, freight_category: category && sameName(category, knownCategories(await freightTable(db))) }
      const isNew = input.isNew === true
      // A row that someone made since is kept: this form has never shown what is in it.
      const isSaved = found(
        await db
          .from("restock_plan_products")
          .upsert({ ...row, costs_checked_on: jakartaDate(new Date()) }, { onConflict: "sku", ignoreDuplicates: isNew })
          .select(),
      )
      if (!isSaved && !(await holds(db, row))) return isNew ? JUST_SET_UP : FAILED
      return updateEstimates(db)
    },
  )
}

/** For new shipments and the plan. The bills there are keep their forwarder: it is chosen in each. */
export async function saveFreightSettings(input: FreightSettingsInput): Promise<SaveResult> {
  return save(
    () => parseFreightSettings(input),
    async (db, row) => {
      const { rates } = await freightTable(db)
      if (!rates.some((rate) => rate.forwarder === row.default_forwarder)) {
        return `${row.default_forwarder} has no prices yet. Add one in the table first.`
      }
      if (!found(await db.from("restock_plan_settings").update(row).eq("id", true).select())) return FAILED
    },
  )
}

/** Only the prices that changed. Without any it still brings the estimates up to date. */
export async function saveFreightRates(input: RateInput[]): Promise<SaveResult> {
  return save(
    () => parseRates(input),
    async (db, changes) => {
      const { rows, rates, categories } = await freightTable(db)
      const { forwarder: usual } = await billSettings(db)
      if (usual === null) return FAILED
      const problem = ratesProblem(changes, rates, categories, usual)
      if (problem) return problem

      try {
        await writeRates(db, changes, rows)
      } catch (problem) {
        console.error("Error saving the freight prices:", problem instanceof Error ? problem.message : problem)
        return SOME_PRICES
      }
      return updateEstimates(db)
    },
  )
}

/** Can be repeated after it stopped halfway: what is saved by then is only written again. */
async function writeRates(db: SupabaseClient, changes: RateChange[], rows: RestockFreightRateRow[]): Promise<void> {
  const idOf = ({ forwarder, category }: { forwarder: string; category: string }) =>
    rows.find((row) => row.forwarder === forwarder && row.category === category)?.id
  // The new prices first: a failure halfway must not leave a forwarder without any.
  const added = changes.flatMap(({ forwarder, category, ratePerM3 }) =>
    ratePerM3 !== null && !idOf({ forwarder, category }) ? [{ forwarder, category, rate_per_m3: ratePerM3 }] : [])
  if (added.length > 0) must(await db.from("restock_freight_rates").insert(added).select())
  for (const change of changes) {
    const id = idOf(change)
    if (!id || change.ratePerM3 === null) continue
    const saved = found(await db.from("restock_freight_rates").update({ rate_per_m3: change.ratePerM3 }).eq("id", id).select())
    if (!saved) throw new Error("A price was removed in the meantime")
  }
  const removed = changes.flatMap((change) => (change.ratePerM3 === null ? idOf(change) ?? [] : []))
  if (removed.length > 0) must(await db.from("restock_freight_rates").delete().in("id", removed))
}

export async function saveClosure(input: ClosureInput): Promise<SaveResult> {
  return save(
    () => parseClosure(input),
    async (db, { id, row }) => {
      if (id === null) {
        must(await db.from("restock_closures").insert(row).select())
      } else if (!found(await db.from("restock_closures").update(row).eq("id", id).select())) {
        return "That closure is gone. Refresh the page."
      }
    },
  )
}

export async function deleteClosure(id: string): Promise<SaveResult> {
  return save(
    () => parseId(id),
    async (db, closureId) => {
      must(await db.from("restock_closures").delete().eq("id", closureId))
    },
  )
}

async function billSettings(db: SupabaseClient) {
  const row = must(
    await db.from("restock_plan_settings").select("manual_balance_on, default_forwarder").maybeSingle(),
  ) as Pick<RestockPlanSettingsRow, "manual_balance_on" | "default_forwarder"> | null
  return { balanceOn: row?.manual_balance_on ?? null, forwarder: row?.default_forwarder ?? null }
}

type OldBill = Pick<
  RestockPaymentRow, "paid_on" | "due_on" | "kind" | "batch_id" | "note" | "forwarder" | "expected_amount" | "boxes" | "amount" | "is_estimate" | "is_disputed"
>

/** Null when a bill may get this forwarder: the usual one, or one with a price. */
async function forwarderProblem(db: SupabaseClient, forwarder: string, usual: string | null): Promise<string | null> {
  if (forwarder === usual) return null
  const priced = await db.from("restock_freight_rates").select("id").eq("forwarder", forwarder)
  return found(priced) ? null : `${forwarder} is not in the price table. Refresh the page.`
}

/**
 * What saving a freight bill changes besides the fields of its form, or why it cannot. `chosen`: the forwarder in the
 * form. `isEstimate`: it still is one after this save.
 */
async function freightOfBill(
  db: SupabaseClient, id: string, old: OldBill, amount: number, isEstimate: boolean, chosen: string | undefined,
): Promise<string | Partial<RestockPaymentRow>> {
  if (old.kind !== "freight") return chosen === undefined ? {} : "Only a freight bill has a forwarder."
  const { forwarder: usual } = await billSettings(db)
  const own = old.forwarder ?? usual
  const forwarder = chosen ?? own
  if (forwarder === null) return {}
  const isMoved = forwarder !== own
  if (isMoved) {
    if (old.paid_on !== null) return "This bill is already paid, so its forwarder stays."
    const problem = await forwarderProblem(db, forwarder, usual)
    if (problem) return problem
  }
  // The same forwarder: what was calculated belongs to the price of its day. A calculation it never had comes now.
  const shown = chosen === undefined ? {} : { forwarder }
  if (!isMoved && old.expected_amount !== null) return shown

  let expected: number | null = null
  if (old.batch_id !== null) {
    const bills = must(await db.from("restock_payments").select("id").eq("kind", "freight").eq("batch_id", old.batch_id)) as { id: string }[]
    // Beside another freight bill it would be for both together.
    if (bills.every((bill) => bill.id === id)) expected = await tryExpectedFreight(db, old.batch_id, forwarder, old.boxes)
  }
  if (!isMoved && expected === null) return shown
  const bill = withForwarder({ amount, isEstimate, isDisputed: old.is_disputed }, expected)
  return { forwarder, amount: bill.amount, expected_amount: bill.expectedAmount }
}

/**
 * Adds a bill for what a payment leaves open of `old`, and gives its id. Before the payment is saved: a rest too many is
 * seen, one that is lost is not.
 */
async function addRest(db: SupabaseClient, old: OldBill, amount: number, today: string): Promise<string> {
  let shipment: { orderDate: string; items: { sku: string; quantity: number }[] } | undefined
  try {
    if (old.batch_id !== null) shipment = (await loadGoods(db, [old.batch_id])).get(old.batch_id)
  } catch (problem) {
    // Only the note is shorter without it.
    console.error("Error reading a shipment for a note:", problem instanceof Error ? problem.message : problem)
  }
  const names = shipment ? await tryNames(db, shipment.items.map((item) => item.sku)) : {}
  const note = restNote(old.kind, old.note, shipment, names, today)
  const [row] = must(await db.from("restock_payments").insert(restBill({ batchId: old.batch_id, amount, dueOn: old.due_on, note, today })).select()) as { id: string }[]
  return row.id
}

/** Runs the save of a payment whose rest is already added, and takes that back unless the payment was saved. */
async function withRest(db: SupabaseClient, restId: string, id: string, amount: number, saveIt: () => Promise<boolean>): Promise<string | void> {
  let failure: unknown = null
  const isSaved = await saveIt().catch((problem: unknown) => {
    failure = problem
    return false
  })
  if (isSaved) return
  try {
    if (failure !== null) {
      // The answer may be lost, but not the save.
      const now = must(await db.from("restock_payments").select("amount, paid_on").eq("id", id).maybeSingle()) as Pick<RestockPaymentRow, "amount" | "paid_on"> | null
      if (now && now.paid_on !== null && Number(now.amount) === amount) return
    }
    must(await db.from("restock_payments").delete().eq("id", restId).select())
  } catch (problem) {
    console.error("Error taking back the rest of a payment:", problem instanceof Error ? problem.message : problem)
    return REST_LEFT
  }
  if (failure !== null) throw failure
  return PAYMENT_CHANGED
}

/** Without an id, adds a bill: of the shipment given, else one of its own. */
export async function savePayment(input: PaymentInput): Promise<SaveResult> {
  // Read before the form is checked: an old paid date is fine only if it is the stored one.
  let old: OldBill | null = null
  return save(
    async () => {
      if (typeof input?.id === "string") {
        old = must(
          await createServiceClient()
            .from("restock_payments")
            .select("paid_on, due_on, kind, batch_id, note, forwarder, expected_amount, boxes, amount, is_estimate, is_disputed")
            .eq("id", input.id)
            .maybeSingle(),
        ) as typeof old
      }
      return parsePayment(input, jakartaDate(new Date()), old?.paid_on)
    },
    async (db, { id, shipment, row, forwarder: chosen, isBilled, isRestDue }) => {
      const now = new Date()
      if (id === null) {
        if (shipment) {
          const batch = must(
            await db.from("inventory_purchase_batches").select("id").eq("id", shipment.batchId).maybeSingle(),
          ) as { id: string } | null
          if (!batch) return "That shipment is gone. Refresh the page."
          const same = await db
            .from("restock_payments")
            .select("id")
            .eq("batch_id", shipment.batchId)
            .eq("kind", shipment.kind)
          if (found(same)) return HAS_BILL
        }
        const { balanceOn, forwarder: usual } = await billSettings(db)
        const freight = shipment?.kind === "freight" ? { batchId: shipment.batchId, forwarder: chosen ?? usual } : null
        const problem = freight?.forwarder ? await forwarderProblem(db, freight.forwarder, usual) : null
        if (problem) return problem
        must(
          await db
            .from("restock_payments")
            .insert({
              ...row,
              batch_id: shipment?.batchId ?? null,
              kind: shipment?.kind ?? "other",
              invoice: null,
              in_balance_at: inBalanceSince(row.paid_on, balanceOn, now),
              expense_ref: null,
              is_estimate: false,
              forwarder: freight?.forwarder ?? null,
              expected_amount: freight?.forwarder ? await tryExpectedFreight(db, freight.batchId, freight.forwarder) : null,
            })
            .select(),
        )
        return
      }

      if (!old) return PAYMENT_GONE

      // Only a new paid date decides the tick; with the same one, a tick by hand stays. Whether finance's expense is still
      // this bill is for the next reading to say.
      let tick: Partial<Pick<RestockPaymentRow, "in_balance_at" | "expense_ref" | "pocket_tick">> = {}
      if (row.paid_on === null) {
        tick = { in_balance_at: null, expense_ref: null, pocket_tick: null }
      } else if (row.paid_on !== old.paid_on) {
        tick = { in_balance_at: inBalanceSince(row.paid_on, (await billSettings(db)).balanceOn, now) }
      }
      // A due date, a note or a forwarder is no bill: only another amount, a new paid date or his word makes it one.
      const isSameDate = row.paid_on === null || row.paid_on === old.paid_on
      const isEstimate = old.is_estimate && !isBilled && isSameDate && row.amount === Number(old.amount)
      const rest = restAfter({
        amount: Number(old.amount), isEstimate: old.is_estimate, paidOn: old.paid_on, isDisputed: old.is_disputed,
        expectedAmount: old.expected_amount === null ? null : Number(old.expected_amount),
      }, row.amount, row.paid_on)
      if (rest !== null && isRestDue === undefined) return `${restQuestion(rest)} Say yes or no, then save again. If you do not see this question, refresh the page.`
      // What was paid is what he typed, also when the freight becomes known only now.
      const freight = await freightOfBill(db, id, old, row.amount, isEstimate && row.paid_on === null, chosen)
      if (typeof freight === "string") return freight
      // Finance's expense was matched to the old amount. The next reading matches it again.
      if ((freight.amount ?? row.amount) !== Number(old.amount)) tick = { ...tick, expense_ref: null }
      // The rest holds all that is still reserved. Left disputed, the paid part would be counted at its higher amount too.
      const settled = rest !== null && isRestDue ? { is_disputed: false } : {}
      const { amount: oldAmount, is_estimate, is_disputed, paid_on: oldPaidOn } = old
      const saveIt = async () => {
        const query = db
          .from("restock_payments")
          .update({ ...row, ...tick, is_estimate: isEstimate, ...freight, ...settled })
          .eq("id", id)
          .eq("amount", oldAmount)
          .eq("is_estimate", is_estimate)
          .eq("is_disputed", is_disputed)
        // Paid or typed over since it was read.
        return found(await (oldPaidOn === null ? query.is("paid_on", null) : query.eq("paid_on", oldPaidOn)).select())
      }
      if (rest !== null && isRestDue) {
        const restId = await addRest(db, old, rest, jakartaDate(now))
        return withRest(db, restId, id, row.amount, saveIt)
      }
      if (!(await saveIt())) return PAYMENT_CHANGED
    },
  )
}

/** The boxes really packed for one shipment. They never change a product's usual box. */
export async function savePackedBoxes(input: PackedBoxesInput): Promise<SaveResult> {
  return save(
    () => parseId(input?.id),
    async (db, id) => {
      const row = must(await db.from("restock_payments").select("*").eq("id", id).maybeSingle()) as RestockPaymentRow | null
      if (!row) return PAYMENT_GONE
      if (row.kind !== "freight" || row.batch_id === null) return "Only the freight of a shipment has boxes."
      const goods = (await loadGoods(db, [row.batch_id])).get(row.batch_id)
      if (!goods) return "That shipment is gone. Refresh the page."
      if (goods.shippingMode === "air") return "Air freight is not calculated from boxes. Type the forwarder's bill."
      const bills = must(await db.from("restock_payments").select("id").eq("kind", "freight").eq("batch_id", row.batch_id)) as unknown[]
      if (bills.length > 1) return "This shipment has more than one freight bill, so its boxes cannot be priced for one of them."

      const skus = goods.items.map((item) => item.sku)
      const costs = { ...(await loadCosts(db, skus)), names: await namesOf(db, skus) }
      const products = goodsProducts(goods.items, costs)
      const back = Array.isArray(input.lines) && input.lines.length === 0
      const known = knownCategories(await freightTable(db))
      const read = back ? { boxes: [], categories: [] } : readPackedBoxes(input.lines, input.categories, goods.items, products, known)
      if (read.errors) return firstBoxError(read.errors)

      if (read.categories.length > 0) await saveCategories(db, read.categories)
      const { forwarder: usual } = await billSettings(db)
      const forwarder = row.forwarder ?? usual
      if (forwarder === null) return FAILED
      const boxes = back ? null : read.boxes
      const priced = read.categories.length > 0 ? { ...(await loadCosts(db, skus)), names: costs.names } : costs
      const { amount } = billAmounts(goods, forwarder, priced, boxes).freight
      const isOpenEstimate = row.is_estimate && !row.is_disputed && row.paid_on === null
      const change: Partial<RestockPaymentRow> = !amount
        // The amount stays, and so does the higher one of a disputed bill. The page says what is missing.
        ? row.is_disputed ? {} : { expected_amount: null }
        : { forwarder, expected_amount: amount, ...(isOpenEstimate ? { amount } : {}) }
      let query = db.from("restock_payments").update({ ...change, boxes }).eq("id", id).eq("is_estimate", row.is_estimate).eq("is_disputed", row.is_disputed)
      query = row.paid_on === null ? query.is("paid_on", null) : query.eq("paid_on", row.paid_on)
      // Paid or typed over since the page was opened.
      if (!found(await query.select())) return "This bill has just changed. Refresh the page and try again."
      // A category set here may price other shipments too. Always, so that a second press also finishes a save that
      // stopped after the category.
      return updateEstimates(db)
    },
  )
}

/** Only for products without one: `readPackedBoxes` names no others. */
async function saveCategories(db: SupabaseClient, chosen: { sku: string; category: string }[]) {
  for (const { sku, category: freight_category } of chosen) {
    // For a product nobody has set up yet. It stays out of the plan until its costs are entered, and its carton with them.
    const row = { sku, freight_category, is_planned: true, carton_size: 1, min_quantity: 1, costs_checked_on: jakartaDate(new Date()) }
    const isAdded = found(await db.from("restock_plan_products").upsert(row, { onConflict: "sku", ignoreDuplicates: true }).select())
    if (!isAdded) must(await db.from("restock_plan_products").update({ freight_category }).eq("sku", sku).select())
  }
}

export async function setPaymentDisputed(id: string, isDisputed: boolean): Promise<SaveResult> {
  return save(
    () => (typeof isDisputed === "boolean" ? parseId(id) : { error: "Say whether you are waiting for a corrected invoice." }),
    async (db, paymentId) => {
      const row = must(
        await db.from("restock_payments").select("kind, paid_on, is_estimate").eq("id", paymentId).maybeSingle(),
      ) as Pick<RestockPaymentRow, "kind" | "paid_on" | "is_estimate"> | null
      if (!row) return PAYMENT_GONE
      // Taking the mark off is always possible.
      if (isDisputed) {
        if (row.kind !== "freight") return "Only a freight bill can wait for a corrected invoice."
        if (row.paid_on !== null) return "This bill is already paid."
        if (row.is_estimate) return "Type the amount on the forwarder's bill first."
      }
      if (!found(await db.from("restock_payments").update({ is_disputed: isDisputed }).eq("id", paymentId).select())) return FAILED
    },
  )
}

/** For the typed balance only. Finance's has its own marks: `expense_ref` and `pocket_tick`. */
export async function setPaymentInBalance(id: string, inBalance: boolean): Promise<SaveResult> {
  return save(
    () => parseId(id),
    async (db, paymentId) => {
      const row = must(
        await db.from("restock_payments").select("paid_on").eq("id", paymentId).maybeSingle(),
      ) as { paid_on: string | null } | null
      if (!row) return PAYMENT_GONE
      const parsed = parseInBalance({ inBalance, paidOn: row.paid_on })
      if (parsed.error !== undefined) return parsed.error

      // It says nothing of the amount, so an estimate stays one.
      const change = { in_balance_at: parsed.value ? new Date().toISOString() : null }
      if (!found(await db.from("restock_payments").update(change).eq("id", paymentId).select())) return FAILED
    },
  )
}

/** The owner's word on whether finance's balance shows a payment. Null leaves it to the readings again. */
export async function setPocketTick(id: string, tick: boolean | null): Promise<SaveResult> {
  return save(
    () => (tick === null || typeof tick === "boolean" ? parseId(id) : { error: "Say whether finance's balance shows this bill." }),
    async (db, paymentId) => {
      const row = must(
        await db.from("restock_payments").select("paid_on").eq("id", paymentId).maybeSingle(),
      ) as { paid_on: string | null } | null
      if (!row) return PAYMENT_GONE
      if (tick !== null && row.paid_on === null) return "Add the date you paid it first."
      if (!found(await db.from("restock_payments").update({ pocket_tick: tick }).eq("id", paymentId).select())) return FAILED
    },
  )
}

/** Reads finance's Restock pocket now, as the scheduler does every morning. A failure leaves the last reading in place. */
export async function refreshFinancePocket(): Promise<SaveResult> {
  return save(
    () => (isFinancePocketConnected(process.env) ? { value: null } : { error: FINANCE_NOT_CONNECTED }),
    async (db) => {
      try {
        await syncFinancePocket({ db, client: createFinancePocketClient(process.env), now: () => new Date() })
      } catch (problem) {
        const said = problem instanceof Error ? problem.message : ""
        const plain = plainError(said)
        if (plain) {
          console.error(`Finance pocket refresh: ${said}`)
          return plain
        }
        // Its text is not ours, so it could quote anything.
        console.error("Finance pocket refresh failed:", problem instanceof Error ? problem.name : "unknown error")
        return FINANCE_FAILED
      }
    },
  )
}

export async function deletePayment(id: string): Promise<SaveResult> {
  return save(
    () => parseId(id),
    async (db, paymentId) => {
      must(await db.from("restock_payments").delete().eq("id", paymentId))
    },
  )
}

const toReceipt = (typed: unknown): Parsed<string> => {
  const receipt = parseReceipt(typed)
  return receipt === null ? { error: RECEIPT_ERROR } : { value: receipt }
}

/** Reads the forwarder's tracking of one shipment now, as the scheduler does every morning for all of them. */
const readShipment = (db: SupabaseClient, batchId: string) => syncTracking({ db, read: readTracking, now: () => new Date() }, batchId)

/** Adds a receipt number to a shipment and reads it at once. It stays when that fails: the page then says why. */
export async function saveReceipt(input: { batchId: string; receipt: string }): Promise<SaveResult> {
  return save(
    () => {
      const [batch, receipt] = [parseId(input?.batchId), toReceipt(input?.receipt)]
      if (batch.error !== undefined) return batch
      return receipt.error !== undefined ? receipt : { value: { batchId: batch.value, receipt: receipt.value } }
    },
    async (db, { batchId, receipt }) => {
      const batch = must(
        await db.from("inventory_purchase_batches").select("restock_status, order_date").eq("id", batchId).maybeSingle(),
      ) as { restock_status: string; order_date: string } | null
      if (!batch) return SHIPMENT_GONE
      if (batch.restock_status !== "in_transit") return "This shipment is already received."
      if (batch.order_date < followedSince(jakartaDate(new Date()))) {
        return "Tracking is only followed for 180 days after the order date, and this order is older."
      }
      const taken = must(await db.from("restock_tracking").select("batch_id").eq("receipt", receipt).maybeSingle()) as { batch_id: string } | null
      if (taken?.batch_id === batchId) return `${receipt} is already on this shipment.`
      if (taken) {
        const other = (await loadGoods(db, [taken.batch_id])).get(taken.batch_id)
        if (!other) return FAILED
        const goods = goodsText(other.items, await tryNames(db, other.items.map((item) => item.sku)))
        return `${receipt} is already on another shipment: ${goods}, ordered ${dayText(other.orderDate)}.`
      }
      must(await db.from("restock_tracking").insert({ receipt, batch_id: batchId, asked_at: new Date().toISOString() }).select())
      try {
        await readShipment(db, batchId)
      } catch (problem) {
        console.error("Error reading a new receipt:", problem instanceof Error ? problem.message : problem)
      }
    },
  )
}

/** The China warehouse date stays: it may have been typed. If not, the next number of the shipment corrects it. */
export async function removeReceipt(receipt: string): Promise<SaveResult> {
  return save(
    () => toReceipt(receipt),
    async (db, number) => {
      must(await db.from("restock_tracking").delete().eq("receipt", number))
    },
  )
}

export async function checkTracking(batchId: string): Promise<SaveResult> {
  return save(
    () => parseId(batchId),
    async (db, id) => {
      const now = new Date()
      const rows = must(await db.from("restock_tracking").select("asked_at").eq("batch_id", id)) as { asked_at: string }[]
      if (rows.length === 0) return "Add a receipt number first."
      const before = now.getTime() - CHECK_AGAIN_MS
      const isFree = rows.every((row) => Date.parse(row.asked_at) < before)
      // The filter again: two presses at once.
      const claimed = isFree && found(
        await db.from("restock_tracking").update({ asked_at: now.toISOString() }).eq("batch_id", id).lt("asked_at", new Date(before).toISOString()).select(),
      )
      if (!claimed) return "This was checked less than a minute ago. Wait a moment, then try again."
      const { read, failed } = await readShipment(db, id)
      if (failed > 0) return "Not everything could be read. The reason is beside the receipt number."
      if (read === 0) return "This shipment is received, or older than 180 days, so it is not followed any more."
    },
  )
}
