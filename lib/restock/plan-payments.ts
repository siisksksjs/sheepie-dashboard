/**
 * Keeps a shipment's bills in step with it. `db` is the service client.
 * A problem here is never thrown, because the shipment itself is already saved. It is logged, and what the owner has to
 * know of it comes back as a sentence for the page.
 */
import type { SupabaseClient } from "@supabase/supabase-js"

import { addDays, jakartaDate } from "@/lib/grow/dates"
import { must } from "@/lib/grow/load"
import type { RestockPaymentRow, RestockPlanSettingsRow, ShippingMode } from "@/lib/types/database.types"

import { billAmounts, billDates, billGrowth, piecesOf, restAfter, sameWay, type BillKind, type Costs, type Goods } from "./plan-bills"
import { unpaidSince, withoutSupplierPayment } from "./plan-money"
import {
  arrivalBillText, arrivalRestText, isRestNote, PAYMENTS_NOT_SYNCED, productLabel, restAddedText, restFailedText, restNote, restUnknownText,
} from "./plan-text"
import { chosenBalance, loadPocket } from "./stored-balance"

export type StoredGoods = Goods & { orderDate: string }
type Shipment = Goods & { id: string; orderDate: string } & (
  /** Only when the shipment is logged for the first time. */
  | { isNew: true }
  /** `before`: the shipment until this edit, or null when that could not be read. */
  | { isNew: false; before: StoredGoods | null }
)
const KINDS: BillKind[] = ["supplier", "packaging", "freight"]

const logged = (what: string, problem: unknown) =>
  console.error(`Restock payments: ${what}:`, problem instanceof Error ? problem.message : problem)

/**
 * The in_balance_at of a payment whose paid date is new or changed: money paid before the balance
 * was typed is already in it. A date that stays keeps what it has, so a tick by hand survives.
 */
export function inBalanceSince(paidOn: string | null, balanceOn: string | null, now: Date): string | null {
  return paidOn !== null && balanceOn !== null && paidOn < balanceOn ? now.toISOString() : null
}

async function loadRows(db: SupabaseClient, batchId: string) {
  return must(await db.from("restock_payments").select("*").eq("batch_id", batchId)) as RestockPaymentRow[]
}

async function loadSettings(db: SupabaseClient) {
  const row = must(await db.from("restock_plan_settings").select("*").maybeSingle()) as RestockPlanSettingsRow | null
  if (!row) throw new Error("The restock plan settings are missing")
  return row
}

/** Without names: only for amounts, not for sentences. */
export async function loadCosts(db: SupabaseClient, skus: string[]): Promise<Costs> {
  return {
    rows: must(await db.from("restock_plan_products").select("*").in("sku", [...new Set(skus)])) as Costs["rows"],
    rates: must(await db.from("restock_freight_rates").select("*")) as Costs["rates"],
    names: {},
  }
}

/** Every product's name by SKU, with its colour when the name does not say it. */
export async function namesOf(db: SupabaseClient, skus: string[]): Promise<Record<string, string>> {
  const products = must(await db.from("products").select("sku, name, variant").in("sku", skus)) as {
    sku: string; name: string; variant: string | null
  }[]
  return Object.fromEntries(products.map((product) => [product.sku, productLabel(product.name, product.variant)]))
}

/** The same for a sentence or a note, which can do with a SKU. */
export const tryNames = (db: SupabaseClient, skus: string[]): Promise<Record<string, string>> =>
  namesOf(db, skus).catch((problem) => {
    logged("the product names were not read", problem)
    return {}
  })

/** What each of these shipments holds, how it travels and when it was ordered, by id. */
export async function loadGoods(db: SupabaseClient, batchIds: string[]): Promise<Map<string, StoredGoods>> {
  const batches = must(await db.from("inventory_purchase_batches").select("id, shipping_mode, order_date").in("id", batchIds)) as {
    id: string; shipping_mode: ShippingMode | null; order_date: string
  }[]
  const items = must(await db.from("inventory_purchase_batch_items").select("batch_id, sku, quantity").in("batch_id", batchIds)) as {
    batch_id: string; sku: string; quantity: number
  }[]
  return new Map(batches.map((batch) => [batch.id, {
    shippingMode: batch.shipping_mode ?? null,
    orderDate: batch.order_date,
    items: items.filter((item) => item.batch_id === batch.id).map(({ sku, quantity }) => ({ sku, quantity: Number(quantity) })),
  }]))
}

/** An open bill for what is still to pay of a shipment's other one. It is an estimate, and no part of the three bills. */
export const restBill = (
  { batchId, amount, dueOn, note, today }: { batchId: string | null; amount: number; dueOn: string; note: string; today: string },
) => ({
  batch_id: batchId, kind: "other" as const, invoice: null, amount, due_on: dueOn > today ? dueOn : today, paid_on: null, in_balance_at: null,
  expense_ref: null, is_estimate: true, note, forwarder: null, expected_amount: null, is_disputed: false, boxes: null,
})

/** What the forwarder should ask for a shipment, or null when that is not known. */
async function expectedFreight(
  db: SupabaseClient, batchId: string, forwarder: string, boxes: RestockPaymentRow["boxes"] = null,
): Promise<number | null> {
  const goods = (await loadGoods(db, [batchId])).get(batchId)
  if (!goods) return null
  const costs = await loadCosts(db, goods.items.map((item) => item.sku))
  return billAmounts(goods, forwarder, costs, boxes).freight.amount || null
}

/** The same, without failing: a bill is saved also when there is nothing to compare it with. */
export async function tryExpectedFreight(...args: Parameters<typeof expectedFreight>): Promise<number | null> {
  return expectedFreight(...args).catch((problem) => {
    logged(`the freight of shipment ${args[1]} was not calculated`, problem)
    return null
  })
}

function samePieces(a: Goods, b: Goods): boolean {
  const pieces = (goods: Goods) => JSON.stringify([...piecesOf(goods)].sort(([x], [y]) => (x < y ? -1 : 1)))
  return pieces(a) === pieces(b)
}

/**
 * What an edit does to a shipment's unpaid freight bill. The calculation follows the goods, also beside a bill that
 * has come; the billed amount follows only while it is an estimate. Boxes typed for other quantities no longer apply.
 * `newDue` is empty while the order date stays.
 */
function freightChanges(
  row: RestockPaymentRow, goods: Goods, before: Goods | null, usual: string, newDue: { due_on?: string }, costs: Costs,
): Partial<RestockPaymentRow> {
  const isEstimate = row.is_estimate && !row.is_disputed
  const dates = isEstimate ? newDue : {}
  // Whether the pieces changed is not known, so nothing typed may be thrown away.
  if (before === null) return dates
  const pieces = samePieces(goods, before)
  const isPacked = row.boxes !== null && row.boxes.length > 0
  // The same goods: a bill that has come, and boxes that were typed, belong to the price of that day.
  const isSettled = pieces && sameWay(goods, before) && (!isEstimate || isPacked)
  if (isSettled && row.expected_amount !== null) return dates

  const isCleared = isPacked && !pieces
  const boxes = isCleared ? { boxes: [] } : {}
  const forwarder = row.forwarder ?? usual
  const { amount, missing } = billAmounts(goods, forwarder, costs, isCleared ? null : row.boxes).freight
  if (amount) return { ...dates, ...boxes, forwarder, expected_amount: amount, ...(isEstimate ? { amount } : {}) }
  // The page says so too: see `notUpdated` and `freightCheck`.
  logged(`the freight of shipment ${row.batch_id} is not known`, missing?.join(", ") ?? "it comes to 0")
  // The amount stays set aside, but a calculation for other goods is not held against the bill. While that is
  // disputed the higher amount stays reserved, and this one may be it.
  return { ...dates, ...boxes, ...(row.is_disputed ? {} : { expected_amount: null }) }
}

type Settings = Awaited<ReturnType<typeof loadSettings>>

/** A new shipment gets an estimate for each of its three bills whose amount is known. */
async function billNewShipment(db: SupabaseClient, batch: Shipment, costs: Costs, settings: Settings, now: Date) {
  const existing = await loadRows(db, batch.id)
  const due = { supplier: batch.orderDate, ...billDates(batch.orderDate, settings, jakartaDate(now)) }
  const amounts = billAmounts(batch, settings.default_forwarder, costs)
  const bills = KINDS.flatMap((kind) => {
    const { amount } = amounts[kind]
    // The table takes no bill of nothing.
    if (!amount || existing.some((row) => row.kind === kind)) return []
    const [supplier, freight] = [kind === "supplier", kind === "freight"]
    // Every row names every column: Supabase refuses a list that does not.
    return [{
      batch_id: batch.id,
      kind,
      invoice: null,
      amount,
      due_on: due[kind],
      paid_on: supplier ? batch.orderDate : null,
      in_balance_at: supplier ? inBalanceSince(batch.orderDate, settings.manual_balance_on, now) : null,
      expense_ref: null,
      is_estimate: true,
      note: null,
      forwarder: freight ? settings.default_forwarder : null,
      expected_amount: freight ? amount : null,
      is_disputed: false,
      boxes: null,
    }]
  })
  // One insert, so that a failure never leaves a shipment with only some of its bills.
  if (bills.length > 0) must(await db.from("restock_payments").insert(bills).select())
}

/**
 * Brings the one bill of a kind up to date. False when its amount does not follow the shipment, because it was paid, is
 * in a balance or was typed: then what the order grew by is in no bill. `growth` is null when that is not known. With
 * `hasRest` an earlier growth has a bill of its own, so this amount stays for the goods it was for.
 */
async function followShipment(
  db: SupabaseClient, row: RestockPaymentRow, batch: Shipment & { isNew: false }, growth: number | null,
  { costs, settings, newDue, hasRest, now }: { costs: Costs; settings: Settings; newDue: { due_on?: string }; hasRest: boolean; now: Date },
): Promise<boolean> {
  const kind = row.kind as BillKind
  if (kind === "freight") {
    if (row.paid_on !== null) return false
    const isBill = !row.is_estimate || row.is_disputed || hasRest
    if (hasRest && row.is_estimate && !row.is_disputed) return false
    const changes = freightChanges(row, batch, batch.before, settings.default_forwarder, newDue, costs)
    // With the growth in a bill of its own, both amounts stay for the old goods. While it is disputed the higher one is
    // reserved, so there also when the growth is not known.
    if (isBill && (growth || hasRest || (row.is_disputed && growth === null))) delete changes.expected_amount
    if (Object.keys(changes).length === 0) return !isBill
    // The filters again: the bill may have been paid or typed over since it was read.
    const saved = must(
      await db
        .from("restock_payments")
        .update(changes)
        .eq("id", row.id)
        .eq("is_estimate", row.is_estimate)
        .eq("is_disputed", row.is_disputed)
        .is("paid_on", null)
        .select()
    ) as unknown[]
    return !isBill && saved.length > 0
  }
  const { is_estimate: isEstimate } = row
  // Its amount is settled. Only the dates of a supplier payment still follow the order, while they are those of the order:
  // a corrected one may say that the typed balance does not show it.
  const isSettled = !isEstimate || hasRest
  if (isSettled) {
    const isOrderDate = batch.before !== null && row.paid_on === batch.before.orderDate && row.paid_on !== batch.orderDate
    if (!hasRest || kind !== "supplier" || !isOrderDate) return false
  }
  if (kind !== "supplier" && row.paid_on !== null) return false
  // The old date decided the tick of the typed balance, so a corrected one decides it again. Not for one that he said is
  // not paid. Finance's marks are for the next reading to correct.
  const moved = kind === "supplier" && row.paid_on !== null && row.paid_on !== batch.orderDate
  // Once a balance shows it, the amount is what was really paid.
  const isShown = row.in_balance_at !== null || row.expense_ref !== null || row.pocket_tick === true
  if (isShown && !moved) return false
  // The balance shows the old amount, so a higher one would pass for paid. Another date or price alone is no other amount.
  const isSameOrder = batch.before !== null && samePieces(batch, batch.before)
  const keepsAmount = isSettled || (isShown && (growth !== 0 || isSameOrder))

  const { amount, missing } = billAmounts(batch, settings.default_forwarder, costs)[kind]
  // The page says so too: see `notUpdated`.
  if (!amount) logged(`shipment ${batch.id} keeps its old ${kind} amount`, missing?.join(", ") ?? "it comes to 0")
  // One product without a cost leaves the whole unknown, but what the new pieces cost may be known. It stays an estimate,
  // so that the page goes on naming the missing cost.
  const newAmount = keepsAmount ? null : amount || (growth ? Number(row.amount) + growth : null)

  const dates = moved ? { due_on: batch.orderDate, paid_on: batch.orderDate } : newDue
  const since = inBalanceSince(batch.orderDate, settings.manual_balance_on, now)
  // A date alone never makes a settled payment pass for shown.
  const tick = !moved || (isSettled && since !== null) ? {} : { in_balance_at: since }

  // Finance's expense was matched to the old amount. The next reading matches it again.
  const isNewAmount = row.expense_ref !== null && Boolean(newAmount) && newAmount !== Number(row.amount)

  const changes = { ...dates, ...tick, ...(newAmount ? { amount: newAmount } : {}), ...(isNewAmount ? { expense_ref: null } : {}) }
  if (Object.keys(changes).length === 0) return true
  // The filters again, as above.
  let query = db
    .from("restock_payments")
    .update(changes)
    .eq("id", row.id)
    .eq("is_estimate", isEstimate)
  query = row.in_balance_at === null ? query.is("in_balance_at", null) : query.eq("in_balance_at", row.in_balance_at)
  query = row.expense_ref === null ? query.is("expense_ref", null) : query.eq("expense_ref", row.expense_ref)
  query = row.paid_on === null ? query.is("paid_on", null) : query.eq("paid_on", row.paid_on)
  return (must(await query.select()) as unknown[]).length > 0 && !keepsAmount
}

/** Whether the page asks for this shipment's supplier payment. Then it is for all of the order, as it is now. */
async function isSupplierAsked(db: SupabaseClient, batch: Shipment, settings: Settings, today: string): Promise<boolean> {
  try {
    const since = unpaidSince(chosenBalance(settings, await loadPocket(db), today), settings.manual_balance_on)
    return withoutSupplierPayment([{ batchId: batch.id, orderDate: batch.orderDate }], [], since).length > 0
  } catch (problem) {
    logged("the balance in use was not read", problem)
    return false
  }
}

/**
 * A new shipment gets its bills. An edit recalculates the estimates it has: an older shipment without them was paid
 * for long ago, and must not be billed again. What the order grew by after its bill was paid or came gets a bill of its
 * own. What comes back is for the owner to read; of a new shipment the page itself lists the bills that are missing.
 */
export async function syncBatchPayments(db: SupabaseClient, batch: Shipment, now = new Date()): Promise<string | undefined> {
  try {
    const items = [...batch.items, ...(batch.isNew ? [] : batch.before?.items ?? [])]
    const costs = await loadCosts(db, items.map((item) => item.sku))
    const settings = await loadSettings(db)
    if (batch.isNew) {
      await billNewShipment(db, batch, costs, settings, now)
      return
    }

    const today = jakartaDate(now)
    const { before } = batch
    const existing = await loadRows(db, batch.id)
    const due = { supplier: batch.orderDate, ...billDates(batch.orderDate, settings, today) }
    // Only another order date moves a due date: he may have typed the one there is. When the old one could not be read,
    // that is not known.
    const isRedated = before !== null && before.orderDate !== batch.orderDate
    const left: Left[] = []
    let hasFailed = false
    for (const kind of KINDS) {
      const rows = existing.filter((row) => row.kind === kind)
      const [row] = rows
      // The page lists a missing bill of packaging or freight until it is there.
      if (!row && (kind !== "supplier" || (await isSupplierAsked(db, batch, settings, today)))) continue
      const forwarder = row?.forwarder ?? settings.default_forwarder
      let follows = false
      if (rows.length > 1) {
        // One estimate for the whole shipment would count the others twice.
        logged(`shipment ${batch.id} has ${rows.length} ${kind} bills, so none was changed`, "check them by hand")
      } else if (row) {
        const growth = before && billGrowth(kind, before, batch, forwarder, costs).amount
        const hasRest = existing.some((other) => other.kind === "other" && isRestNote(other.note, kind))
        const newDue = isRedated ? { due_on: due[kind] } : {}
        try {
          follows = await followShipment(db, row, batch, growth, { costs, settings, newDue, hasRest, now })
        } catch (problem) {
          // The others still get theirs.
          logged(`the ${kind} bill of shipment ${batch.id} was not changed`, problem)
          hasFailed = true
          continue
        }
      }
      if (!follows) {
        const settles = rows.length === 1 && row.is_estimate && row.paid_on !== null ? row.id : null
        left.push({ kind, dueOn: rows.map((bill) => bill.due_on).sort()[0] ?? due[kind], forwarder, settles })
      }
    }
    const said = await billGrowths(db, batch, left, costs, today)
    return [said, hasFailed && PAYMENTS_NOT_SYNCED].filter(Boolean).join(" ") || undefined
  } catch (problem) {
    logged(`shipment ${batch.id} was not synced`, problem)
    return batch.isNew ? undefined : PAYMENTS_NOT_SYNCED
  }
}

/**
 * From here on these amounts are what was paid for the old goods, and no edit works them out again. Only once the growth
 * was added: without that bill, working it out again is what puts the growth back in the plan.
 */
async function settle(db: SupabaseClient, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  try {
    must(await db.from("restock_payments").update({ is_estimate: false }).in("id", ids).select())
  } catch (problem) {
    // The note of the new bill says the same to the next edit.
    logged("a payment was not settled", problem)
  }
}

/** A bill that does not follow the shipment. `settles`: a paid estimate, which is no longer one once its growth has a bill. */
type Left = { kind: BillKind; dueOn: string; forwarder: string; settles: string | null }

/** Adds what the order grew by for the bills that do not follow it, and says so. */
async function billGrowths(
  db: SupabaseClient, batch: Shipment & { isNew: false }, left: Left[], costs: Costs, today: string,
): Promise<string | undefined> {
  const { before } = batch
  if (left.length === 0) return
  if (before === null) return restUnknownText(left.map(({ kind }) => kind), [])

  const names = await tryNames(db, [...before.items, ...batch.items].map((item) => item.sku))
  const growths = left.map((bill) => ({ ...bill, growth: billGrowth(bill.kind, before, batch, bill.forwarder, { ...costs, names }) }))
  const rests = growths.flatMap(({ kind, dueOn, settles, growth: { amount } }) => (amount ? [{ kind, dueOn, amount, settles }] : []))
  const unknown = growths.filter(({ growth }) => growth.amount === null)

  let said: string | null = null
  if (rests.length > 0) {
    try {
      must(
        await db
          .from("restock_payments")
          .insert(rests.map(({ kind, amount, dueOn }) => restBill({ batchId: batch.id, amount, dueOn, note: restNote(kind, null, batch, names, today), today })))
          .select()
      )
      said = restAddedText(rests)
      await settle(db, rests.flatMap(({ settles }) => settles ?? []))
    } catch (problem) {
      logged(`what shipment ${batch.id} grew by was not added`, problem)
      said = restFailedText(rests)
    }
  }
  const missing = [...new Set(unknown.flatMap(({ growth }) => growth.missing ?? []))]
  return [said, unknown.length > 0 && restUnknownText(unknown.map(({ kind }) => kind), missing)].filter(Boolean).join(" ") || undefined
}

/**
 * After a rate, box or category changed: gives the unpaid freight estimates their new amount, each at its own
 * forwarder. Goods on the water do not change ship because the usual forwarder did. A bill that is typed, disputed or
 * paid, or has its own boxes, belongs to the old price; it only gets a calculation it never had.
 * Throws, so that the save can say what was not done; running it again puts it right.
 */
export async function recalculateFreight(db: SupabaseClient): Promise<void> {
  const settings = await loadSettings(db)
  const open = must(await db.from("restock_payments").select("*").eq("kind", "freight").is("paid_on", null)) as RestockPaymentRow[]
  const isOpenEstimate = (row: RestockPaymentRow) => row.is_estimate && !row.is_disputed
  const due = open.filter((row) =>
    row.batch_id !== null && (row.expected_amount === null || (isOpenEstimate(row) && !row.boxes?.length)))
  if (due.length === 0) return

  const batchIds = [...new Set(due.flatMap((row) => row.batch_id ?? []))]
  const goodsOf = await loadGoods(db, batchIds)
  const costs = await loadCosts(db, [...goodsOf.values()].flatMap(({ items }) => items.map((item) => item.sku)))
  const bills = must(await db.from("restock_payments").select("batch_id").eq("kind", "freight").in("batch_id", batchIds)) as { batch_id: string }[]

  for (const row of due) {
    const goods = goodsOf.get(row.batch_id!)
    if (!goods || goods.shippingMode === "air") continue
    if (bills.filter((bill) => bill.batch_id === row.batch_id).length > 1) {
      logged(`shipment ${row.batch_id} has several freight bills, so none was changed`, "check them by hand")
      continue
    }
    const forwarder = row.forwarder ?? settings.default_forwarder
    const { amount } = billAmounts(goods, forwarder, costs, row.boxes).freight
    // Not known: the old amount stays set aside, without a calculation at a price that is gone.
    if (!amount && row.expected_amount === null) continue
    const change = !amount ? { expected_amount: null } : { forwarder, expected_amount: amount, ...(isOpenEstimate(row) ? { amount } : {}) }
    must(
      await db
        .from("restock_payments")
        .update(change)
        .eq("id", row.id)
        .eq("is_estimate", row.is_estimate)
        .eq("is_disputed", row.is_disputed)
        .is("paid_on", null)
        .select()
    )
  }
}

/**
 * Puts what is known on arrival day into the shipment's unpaid freight bill. Its other bills stay as they are. What
 * comes back is what the owner typed that is not in the plan.
 */
export async function recordFreightBill(
  db: SupabaseClient,
  input: { batchId: string; amount: number | null; paidOn: string | null; arrivedOn: string },
  now = new Date(),
): Promise<string | undefined> {
  const { batchId, amount, paidOn, arrivedOn } = input
  const notSaved = (problem: Parameters<typeof arrivalBillText>[0]) =>
    arrivalBillText(problem, { amount: amount !== null, paidOn: paidOn !== null })
  try {
    const bills = (await loadRows(db, batchId)).filter((row) => row.kind === "freight")
    const unpaid = bills.filter((row) => row.paid_on === null)
    if (unpaid.length > 1) {
      logged(`shipment ${batchId} has ${unpaid.length} unpaid freight bills, so none was changed`, "check them by hand")
      return notSaved("several")
    }
    const settings = await loadSettings(db)
    const dueOn = addDays(arrivedOn, settings.freight_days)
    // The owner typed it, so it is no longer an estimate, even over an invoice. What was calculated stays beside it.
    const typed = amount === null ? {} : { amount, is_estimate: false }
    const paid: Partial<RestockPaymentRow> =
      paidOn === null ? { due_on: dueOn } : { paid_on: paidOn, in_balance_at: inBalanceSince(paidOn, settings.manual_balance_on, now) }

    if (unpaid.length === 1) {
      const [bill] = unpaid
      const forwarder = bill.forwarder ?? settings.default_forwarder
      const rest = amount === null ? null : restAfter({
        amount: Number(bill.amount), isEstimate: bill.is_estimate, paidOn: null, isDisputed: bill.is_disputed,
        expectedAmount: bill.expected_amount === null ? null : Number(bill.expected_amount),
      }, amount, paidOn)
      // One it never had. Beside another freight bill it would be for both together.
      const expected = amount !== null && bill.expected_amount === null && bills.length === 1
        ? await tryExpectedFreight(db, batchId, forwarder, bill.boxes)
        : null
      const saved = must(
        await db
          .from("restock_payments")
          .update({ ...typed, ...paid, ...(expected === null ? {} : { forwarder, expected_amount: expected }) })
          .eq("id", bill.id)
          .is("paid_on", null)
          .select()
      ) as unknown[]
      if (saved.length === 0) {
        logged(`the freight bill of shipment ${batchId} was not saved`, "it was paid or deleted meanwhile")
        return notSaved("failed")
      }
      return rest === null ? undefined : arrivalRestText(rest)
    } else if (bills.length > 0) {
      if (amount === null && paidOn === null) return
      // Already paid: a second bill would take the money out twice.
      logged(`shipment ${batchId} has its freight bill paid, so what was typed was not added`, "check it by hand")
      return notSaved("paid")
    } else if (amount !== null) {
      must(
        await db
          .from("restock_payments")
          .insert({
            batch_id: batchId,
            kind: "freight",
            invoice: null,
            amount,
            paid_on: null,
            in_balance_at: null,
            ...paid,
            due_on: dueOn,
            expense_ref: null,
            is_estimate: false,
            note: null,
            forwarder: settings.default_forwarder,
            expected_amount: await tryExpectedFreight(db, batchId, settings.default_forwarder),
            is_disputed: false,
            boxes: null,
          })
          .select()
      )
    } else {
      logged(`shipment ${batchId} has no freight bill and no amount was given`, "none was added")
      return notSaved("no bill")
    }
  } catch (problem) {
    logged(`the freight bill of shipment ${batchId} was not saved`, problem)
    return notSaved("failed")
  }
}
