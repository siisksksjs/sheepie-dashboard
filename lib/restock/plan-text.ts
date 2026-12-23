/** What the restock plan tells the shop owner. Pure, and the same on the server and in the browser. */
import { addDays, daysInclusive, jakartaDate } from "@/lib/grow/dates"
import { parseWhole } from "@/lib/grow/extras-form"
import { formatCurrency } from "@/lib/utils"

import type { CashMove, Closure, OrderReason } from "./plan"
import { withForwarder, type BillKind, type NotUpdated } from "./plan-bills"
import type { compareForwarders, FreightResult, PackedBox } from "./freight"
import { expensesReadSince, isTakenOff, POCKET_FRESH_DAYS, reservedAmount, type BalanceSource, type ChosenBalance, type ForwarderTotal, type Payment, type PocketReading } from "./plan-money"
import type { RestockPlanData } from "./plan-query"
import type { billsNow, ShownStockout } from "./plan-view"

/** A smaller loss is not worth a sentence. */
const LOSS_WORTH_SAYING = 100_000

const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" })
const jakartaTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })

/** "18.0M", for a table whose caption names the currency. */
export function shortAmount(amount: number): string {
  const size = Math.abs(amount)
  const text = size >= 999_500 ? `${(Math.round(size / 100_000) / 10).toFixed(1)}M` : size >= 1_000 ? `${Math.round(size / 1_000)}K` : `${Math.round(size)}`
  return amount < 0 && text !== "0" ? `-${text}` : text
}

/** "Rp 18.0M" */
export function millions(amount: number): string {
  const text = shortAmount(amount)
  return text.startsWith("-") ? `-Rp ${text.slice(1)}` : `Rp ${text}`
}

/** "Jan 4". With `today`, a date of an earlier year or a year or more ahead gets its year. */
export function dayText(date: string, today?: string): string {
  const text = day.format(new Date(`${date}T00:00:00Z`))
  const clear = !today || (date.slice(0, 4) >= today.slice(0, 4) && date < addDays(today, 365))
  return clear ? text : `${text}, ${date.slice(0, 4)}`
}

/** "Jan" for "2027-01" */
export const monthText = (yearMonth: string) => month.format(new Date(`${yearMonth}-01T00:00:00Z`))

/** "Jan 8 – 20" or "Jan 28 – Feb 21" */
export function dayRange(start: string, end: string, today: string): string {
  const [from, to] = [dayText(start, today), dayText(end, today)]
  if (start === end) return from
  const short = start.slice(0, 7) === end.slice(0, 7) && !from.includes(",") && !to.includes(",")
  return `${from} – ${short ? Number(end.slice(8)) : to}`
}

export function everyText(days: number): string {
  if (days === 1) return "every day"
  if (days === 7) return "every week"
  return days % 7 === 0 ? `every ${days / 7} weeks` : `every ${days} days`
}

/** The end of a reason: what kept the order from being placed sooner. */
const waitingText = (waitingFor: OrderReason["waitingFor"]): string =>
  waitingFor === null ? "" : waitingFor === "money" ? " Waiting for money." : " Waiting for the factory to reopen."

export function reasonText(reason: OrderReason, nextOrderDate: string | null, outNow = false): string {
  const { runsOutOn, lossIfLater, waitingFor } = reason
  const parts = [
    outNow ? "Out of stock now." : runsOutOn ? `Runs out ${dayText(runsOutOn)}.` : "Stock would last without this order.",
  ]
  if (nextOrderDate && lossIfLater >= LOSS_WORTH_SAYING) {
    parts.push(`Waiting until ${dayText(nextOrderDate)} would lose about ${millions(lossIfLater)}.`)
  }
  return `${parts.join(" ")}${waitingText(waitingFor)}`
}

/** For an order that is there because shipping may take longer than usual. */
export const slowText = (slowDays: number, what: string, on: string, waitingFor: OrderReason["waitingFor"] = null): string =>
  `In case shipping is slow: if it takes ${slowDays} days, ${what} runs out ${dayText(on)}.${waitingText(waitingFor)}`

function agoText(date: string, today: string): string {
  const days = daysInclusive(date, today) - 1
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`
}

/** Older than this, how far finance's expenses reach is said beside the balance. */
const EXPENSES_UNSAID_DAYS = 2

/** Where the balance comes from and how old it is. */
export function balanceText(balance: NonNullable<ChosenBalance>, today: string): string {
  if (balance.source === "manual") return `Typed in ${agoText(balance.asOf, today)}`
  const { expensesThrough } = balance
  return expensesThrough < addDays(today, -EXPENSES_UNSAID_DAYS)
    ? `From finance, expenses only up to ${dayText(expensesThrough, today)}`
    : "From finance"
}

/** "40%, from finance", once finance was read. */
export const shareText = (share: number, pocket: PocketReading | null): string => `${share}%${pocket ? ", from finance" : ""}`

/** The pocket is only a part of finance's money, and not all of that is in the bank. */
export const cashText = ({ cashNow }: PocketReading): string =>
  `All pockets together: ${millions(cashNow)}, including money still in the Shopee and Tokopedia wallets.`

/** `counted` is finance's part of the amount, or null when all of it is estimated. */
export function nextSplitText({ amount, counted }: CashMove & { counted: number | null }, { incomeThrough }: PocketReading, today: string): string {
  if (counted === null) return "Estimate from your usual income"
  return `Estimate, ${counted === amount ? "all" : millions(counted)} of it counted up to ${dayText(incomeThrough, today)}`
}

const readOn = ({ readAt }: PocketReading) => jakartaDate(new Date(readAt))

/** Before the timeline, so that a bill without an amount is never overlooked. Null when there is none. */
export const uncountedBillsText = (count: number): string | null =>
  count === 0 ? null : count === 1 ? "1 bill has no amount yet, so this plan does not count it." : `${count} bills have no amount yet, so this plan does not count them.`

/** The bills due now, and the most important other thing about them. `uncounted`: how many have no amount, so it is not known whether they are due. */
export function billsText({ due, sent, kept, later, next }: ReturnType<typeof billsNow>, uncounted: number, today: string): { value: string; note: string | null } {
  const paid = sent.amount + kept.amount
  return {
    value: due.count > 0 ? millions(due.amount) : uncounted > 0 ? "None known" : "None",
    note: paid > 0 ? `Plus ${millions(paid)} paid, not in the balance yet` : next && `${millions(later.amount)} more later, next on ${dayText(next.date, today)}`,
  }
}

/** What is wrong with finance's balance and what to do, or null. A new reading may cure all of it, so an old one comes first. */
export function pocketNotice(
  { pocket, isOldReading, balance, missedSplitOn, payments }: Pick<RestockPlanData, "pocket" | "isOldReading" | "balance" | "missedSplitOn" | "payments">,
  today: string,
): string | null {
  if (!pocket) return null
  const { expensesThrough, isBeforeUpload, isBeforeSettings } = pocket
  const lastRead = `was last read on ${dayText(readOn(pocket), today)}.`
  if (balance?.source === "pocket") {
    const facts = [
      isOldReading ? `Finance's balance ${lastRead}` : isBeforeUpload && "This balance is from before finance's last upload.",
      !isOldReading && isBeforeSettings && payments.some((payment) => payment.paidOn !== null && payment.pocketTick === null && !isTakenOff(payment, "pocket")) &&
        "Finance changed its settings after this balance, so the plan could not look for your paid bills in its expenses and still subtracts them.",
      missedSplitOn && `Finance's money of ${missedSplitOn === today ? "today" : dayText(missedSplitOn, today)} is not in this balance yet, so the plan does not count it.`,
    ].filter(Boolean)
    if (facts.length === 0) return null
    return `${facts.join(" ")} ${isOldReading ? "Press Refresh now." : "Open finance's page once, then press Refresh now."}`
  }
  if (isOldReading) {
    const again = expensesThrough >= addDays(today, -POCKET_FRESH_DAYS)
      ? "Press Refresh now to use finance's again."
      : `Press Refresh now. Finance's balance is used again only if its expenses then reach the last ${POCKET_FRESH_DAYS} days.`
    return balance
      ? `The plan uses the balance you typed: finance's balance ${lastRead} ${again}`
      : `Finance's balance is too old to use: it ${lastRead} Press Refresh now, or type the balance below.`
  }
  const reach = `expenses only reach ${dayText(expensesThrough, today)}, over 7 days ago.`
  const steps = `${isBeforeUpload ? "" : "upload the latest expenses there, "}open finance's page once, then press Refresh now.`
  return balance
    ? `The plan uses the balance you typed: finance's ${reach} To use finance's balance again, ${steps}`
    : `Finance's balance is too old to use: its ${reach} ${steps[0].toUpperCase()}${steps.slice(1)} Or type the balance below.`
}

/** In Settings: whether the plan uses finance's balance, and why not. */
export function pocketUseText(
  { pocket, isOldReading, balance }: { pocket: PocketReading; isOldReading: boolean; balance: ChosenBalance }, today: string,
): string {
  if (balance?.source === "pocket") return "The plan uses this balance. One you type below is only used when finance's expenses are over 7 days old."
  if (isOldReading) return "This reading is too old, so the plan does not use it."
  return `Its expenses only reach ${dayText(pocket.expensesThrough, today)}, over 7 days ago, so the plan does not use it.`
}

/** The balance in use, as the page calls it. */
export const accountName = (source: BalanceSource): string => (source === "pocket" ? "Restock pocket" : "stock account")

/** How many payments are already in the balance, and since when they are listed. */
export const inBalanceText = (count: number, source: BalanceSource, today: string): string =>
  source === "pocket" ? `${count}: found since ${dayText(expensesReadSince(today), today)}, or set by hand` : `${count} in the last 30 days`

/** The last reading, in Settings. */
export function readText(pocket: PocketReading, today: string): string {
  const on = readOn(pocket)
  return `${millions(pocket.amount)}, read ${on >= addDays(today, -1) ? agoText(on, today) : dayText(on, today)} at ${jakartaTime.format(new Date(pocket.readAt))}`
}

/** `amount`: of all `count` orders of that day. */
export function aboveCashText(amount: number, count: number, { cashNow }: PocketReading): string {
  const what = count === 1 ? `The next order's supplier bill of ${millions(amount)} is` : `The next order's ${count} supplier bills, ${millions(amount)} together, are`
  return `${what} more than all pockets hold together (${millions(cashNow)}). Ask finance before you order.`
}

/** With finance's balance: whether that shows a paid bill, and what to do when it should by now. */
export function pocketMark(
  { paidOn, expenseRef, pocketTick }: Pick<Payment, "paidOn" | "expenseRef" | "pocketTick">, expensesThrough: string, today: string,
): { text: string; hint: string | null } {
  if (pocketTick !== null) return { text: `Set by hand: ${pocketTick ? "taken off" : "not taken off"}`, hint: null }
  // A reference starts with its day.
  if (expenseRef !== null) return { text: `Found in finance's expenses, ${dayText(expenseRef.split("|")[0], today)}`, hint: null }
  return {
    text: "Not found in finance's expenses yet",
    hint: paidOn !== null && paidOn < expensesThrough
      ? `Check this one: finance's expenses already reach ${dayText(expensesThrough, today)}. If it is among them, the plan takes it off a second time.`
      : null,
  }
}

export function closureText({ name, start, kind, upliftPercent }: Closure, stopDaysBefore: number): string {
  if (kind === "supplier_closed") return `${name}: factory closed, no orders from ${dayText(addDays(start, -stopDaysBefore))}`
  if (kind === "delivery_closed") return `${name}: no deliveries`
  return `${name}: ${upliftPercent > 0 ? `${upliftPercent}% more` : "usual"} sales expected`
}

/** When a product is out. `earliest`: when an order placed at the first chance would land. */
export function stockoutText({ from, to }: Pick<ShownStockout, "from" | "to">, today: string, earliest: string | null): string {
  const isNow = from <= addDays(today, 1)
  if (to === null) return `Out from ${isNow ? "now on" : dayText(from, today)}. No order in this plan refills it.`
  const out = isNow ? `until ${dayText(to, today)}` : dayRange(from, to, today)
  return `Out ${out}.${earliest !== null && to < earliest ? " A new sea order cannot arrive sooner." : ""}`
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")

/** A product's name with its colour, unless the name says it already or there is only one. */
export function productLabel(name: string, variant: string | null): string {
  const colour = words(variant ?? "")
  const isKnown = colour === "" || colour === "standard" || ` ${words(name)} `.includes(` ${colour} `)
  return isKnown ? name : `${name} · ${variant!.trim()}`
}

export const itemsText = (items: { sku: string; quantity: number }[], names: Record<string, string>) =>
  items.map(({ sku, quantity }) => `${names[sku] ?? sku} ${quantity.toLocaleString("id-ID")}`).join(", ")

/** What a bill is for, as the page calls it. */
export const BILL_KIND = { supplier: "Supplier bill", packaging: "Local packaging", freight: "Freight", other: "Other bill" }

/** What a payment is for, in one line and a smaller second one. */
export function paymentText(
  payment: Payment,
  shipment: { orderDate: string; items: { sku: string; quantity: number }[] } | undefined,
  names: Record<string, string>,
  today: string,
): { title: string; detail: string } {
  const kind = BILL_KIND[payment.kind]
  const title = (shipment && itemsText(shipment.items, names)) || payment.note || kind
  const detail = [
    kind,
    shipment && `ordered ${dayText(shipment.orderDate, today)}`,
    payment.invoice && `invoice ${payment.invoice}`,
    payment.note,
  ].filter((part) => part && part !== title)
  return { title, detail: detail.join(" · ") }
}

const PART_NAME: Record<BillKind, string> = { supplier: "supplier bill", packaging: "local packaging", freight: "freight" }
const listed = (parts: string[], and = " and ") => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")}${and}${parts.at(-1)}`)
const ADD_BILL = 'under Bills with "Add a bill"'

/** Whether a note is that of the rest of a shipment's bill of this kind: see `restNote`. Older notes say "supplier payment". */
export const isRestNote = (note: string | null, kind: BillKind): boolean =>
  note !== null && (note.startsWith(`Rest of the ${PART_NAME[kind]}`) || (kind === "supplier" && note.startsWith("Rest of the supplier payment")))

/** The note of a bill for what is still to pay of another one. `note`: of that other bill, when it is of no kind. */
export function restNote(
  kind: Payment["kind"], note: string | null,
  shipment: { orderDate: string; items: { sku: string; quantity: number }[] } | undefined, names: Record<string, string>, today: string,
): string {
  // A second part payment leaves the rest of the same bill.
  if (kind === "other" && note?.startsWith("Rest of ")) return note
  const what = kind === "other" ? note ?? "a bill" : `the ${PART_NAME[kind]}`
  const items = shipment && itemsText(shipment.items, names)
  return `Rest of ${what}${items ? ` for ${items}` : ""}${shipment ? `, ordered ${dayText(shipment.orderDate, today)}` : ""}`
}

type Rest = { kind: BillKind; amount: number }
const restList = (rests: Rest[]) => listed(rests.map(({ kind, amount }) => `the rest of the ${PART_NAME[kind]}, ${millions(amount)}`), ", and ")

/** After an edit: the bills it added, because the old ones were paid or came before it. */
export const restAddedText = (rests: Rest[]): string => `Added under Bills, because this order grew: ${restList(rests)}.`

/** After an edit whose new bills could not be saved. They are worked out from the old contents, which are gone. */
export function restFailedText(rests: Rest[]): string {
  const text = restList(rests)
  return `${text[0].toUpperCase()}${text.slice(1)}, could not be added. Add ${rests.length === 1 ? "it" : "them"} ${ADD_BILL}.`
}

/** After an edit: what may be missing. `missing` is empty when the old contents could not be read. */
export function restUnknownText(kinds: BillKind[], missing: string[]): string {
  const why = missing.length > 0 ? missing.join(". ") : "what this order held before could not be read"
  return `The plan may miss part of ${listed(kinds.map((kind) => `the ${PART_NAME[kind]}`))}: ${why}. Check the order, and add what is still to pay ${ADD_BILL}.`
}

export const PAYMENTS_NOT_SYNCED =
  `The shipment was saved, but its bills were not all brought up to date. Compare them with the order under Bills, and add what is missing with "Add a bill".`

/** In the form of a bill that is paid with much less than it was. */
export const restQuestion = (rest: number): string => `Is the rest, ${millions(rest)}, still to pay?`

/** Why the freight typed on arrival is not in the plan, or null when nothing typed was lost. */
export function arrivalBillText(
  problem: "failed" | "several" | "paid" | "no bill", typed: { amount: boolean; paidOn: boolean },
): string | undefined {
  const what = typed.amount ? "the freight amount" : "the freight paid date"
  const lead = "The shipment arrived, but"
  if (!typed.amount && !typed.paidOn) {
    return problem === "failed" ? `${lead} its freight bill was not brought up to date. Check it under Bills.` : undefined
  }
  if (problem === "paid") return `${lead} its freight is already marked paid, so ${what} was not saved. Check it under Bills.`
  if (problem === "no bill") return `${lead} ${what} was not saved: the plan has no freight bill for it. Type its amount under Bills.`
  const next = typed.amount ? "Type" : "Add"
  return problem === "several"
    ? `${lead} it has more than one unpaid freight bill, so ${what} was not saved. ${next} it under Bills.`
    : `${lead} ${what} was not saved. ${next} it under Bills.`
}

/** On arrival there is no question about the rest, so it is only named. */
export const arrivalRestText = (rest: number): string =>
  `The freight you paid is ${millions(rest)} less than the plan expected. If the rest is still to pay, add it ${ADD_BILL}.`

/** One payment that saving a balance counts as already taken out. */
export function tickedPaymentText(
  payment: Payment,
  shipment: Parameters<typeof paymentText>[1],
  names: Record<string, string>,
  today: string,
): string {
  const { title } = paymentText(payment, shipment, names, today)
  // A shipment can have several.
  const kind = shipment && ((payment.kind === "other" && payment.note) || BILL_KIND[payment.kind].toLowerCase())
  const paid = payment.paidOn && `paid ${dayText(payment.paidOn, today)}`
  return [title, kind, formatCurrency(payment.amount), paid].filter(Boolean).join(", ")
}

/** Why the dates in the plan may be too late: it never saw this money. */
export function missedTransferText({ date, amount }: CashMove, today: string): string {
  const about = `about ${millions(amount)}`
  return date === today
    ? `Today's transfer (${about}) is not in the balance you typed. Update the balance once it arrives.`
    : `The ${dayText(date, today)} transfer (${about}) came after you typed the balance, so this plan does not count it.`
}

/** Under the balance field. */
export function balanceHelp({ last, nextTransferOn, today }: {
  last: { amount: number; on: string } | null; nextTransferOn: string | null; today: string
}): string {
  return [
    nextTransferOn === today && "Today is a transfer day: enter the balance after the transfer has arrived.",
    "Include every bill you have paid so far. If the account is overdrawn, start with a minus.",
    last && `Last typed in: ${formatCurrency(last.amount)} on ${dayText(last.on, today)}.`,
  ].filter(Boolean).join(" ")
}

/** Under a packaging or freight field: the two are billed apart, so one typed for both would hide the other. */
export function costHelp(part: "packaging" | "freight", bill: { amount: number; isEstimate: boolean; hasInvoice: boolean } | null): string {
  const only = part === "freight" ? "freight only. Local packaging is a separate bill." : "local packaging only. Freight is a separate bill."
  if (!bill) return `Enter ${only}`
  return `${bill.hasInvoice ? "Invoice" : bill.isEstimate ? "Estimated" : "Recorded"} ${formatCurrency(bill.amount)}, for ${only}`
}

/** Under the amount that a form starts with, while the plan has none. */
export const CALCULATED = "Calculated from the costs in Settings. Change it if the bill differs."

/** Under an estimate whose amount may be wrong. */
export const notUpdatedText = ({ missing, now, checkPaid }: NotUpdated): string =>
  checkPaid
    ? "This amount is an estimate. Check that it is what you paid."
    : `Amount not updated: ${missing ? missing.join(". ") : `the costs in Settings now give ${formatCurrency(now)}`}.`

/** "Rp 0.4M more than calculated" */
export function gapAmount(gap: number): string {
  const size = Math.abs(gap)
  const amount = size >= 100_000 ? `Rp ${(size / 1_000_000).toFixed(1)}M` : millions(size)
  return `${amount} ${gap > 0 ? "more" : "less"} than calculated`
}

export const gapText = (forwarder: string, gap: number): string => `${forwarder} billed ${gapAmount(gap)}.`

/** Null for a bill that is not disputed: the plan counts the one amount it shows. */
export function countedText(bill: Pick<Payment, "amount" | "expectedAmount" | "isDisputed">): string | null {
  const { amount, expectedAmount, isDisputed } = bill
  if (!isDisputed) return null
  const which = amount === expectedAmount ? "" : amount > (expectedAmount ?? 0) ? "the billed " : "the calculated "
  return `The plan counts ${which}${formatCurrency(reservedAmount(bill))}.`
}

export const freightText = (forwarder: string, { amount, missing }: FreightResult): string =>
  amount === null ? `Freight with ${forwarder} is not known: ${missing.join(". ")}.` : `Freight with ${forwarder}: ${formatCurrency(amount)}.`

/** In the form of an unpaid freight bill, once another forwarder is chosen. */
export function forwarderChangeText(
  forwarder: string, bill: Pick<Payment, "amount" | "isEstimate" | "isDisputed">, result: FreightResult,
): string {
  const { amount } = result
  const counted = countedText({ ...bill, ...withForwarder(bill, amount) })
  const effect = counted ?? (bill.isEstimate
    ? amount === null ? `The plan keeps ${formatCurrency(bill.amount)} set aside.` : "The estimate becomes this amount."
    : amount === null ? "The amount above stays, but it cannot be checked." : "The amount above stays.")
  return `${freightText(forwarder, result)} ${effect}`
}

export const PIECES_CHANGED = "The number of pieces changed. Type the boxes again."

/** The boxes typed for a shipment, one line for each size. */
export const boxesText = (boxes: PackedBox[], names: Record<string, string>): string[] =>
  boxes.map(({ skus, boxes: count, lengthCm, widthCm, heightCm }) =>
    `${count} ${count === 1 ? "box" : "boxes"} of ${lengthCm} × ${widthCm} × ${heightCm} cm: ${skus.map((sku) => names[sku] ?? sku).join(", ")}`)

/** What a forwarder is still owed. */
export function forwarderTotalText({ amount, count, disputed, estimates }: ForwarderTotal): string {
  const parts = [disputed > 0 && `${disputed} waiting for a corrected invoice`, estimates > 0 && `${estimates} still an estimate`].filter(Boolean)
  return `${formatCurrency(amount)} in ${count} ${count === 1 ? "bill" : "bills"}${parts.length > 0 ? `: ${parts.join(", ")}` : ""}`
}

/** Under the next order. Null when there is nothing to compare. */
export function comparisonText(
  { options, leftOut }: ReturnType<typeof compareForwarders>, usual: string,
): { line: string | null; leftOut: string | null } | null {
  if (options.length < 2 && leftOut.length === 0) return null
  const list = options.map(({ forwarder, amount }) => `${forwarder} ${formatCurrency(amount)}${forwarder === usual ? " (your usual)" : ""}`)
  return {
    line: list.length > 0 ? `Freight by sea, cheapest first: ${list.join(" · ")}` : null,
    leftOut: leftOut.length > 0 ? `Not compared: ${leftOut.flatMap(({ missing }) => missing).join(". ")}.` : null,
  }
}

/** What a product lacks, for a line that already names it. */
export const missingText = (name: string, missing: string[]): string =>
  missing.map((sentence) => (sentence.startsWith(`${name} has `) ? sentence.slice(name.length + 5) : sentence)).join(", ")

export const REMOVE_SHIPMENT =
  "Remove this shipment? It deletes the shipment and all its bills, the paid ones too. A paid bill that is not in the balance yet is then no longer counted, so the plan would show more money than you have. Stock does not change, because it never arrived."

export const LOG_ORDER_NOTE = "Log it after you order. It is recorded as ordered and paid today."

export const ARRIVAL_NO_ANSWER = "No answer came back. Refresh the page to see if it was received."

/**
 * Why a supplier order did not go through. `serverError` is null when no answer came back, and then it may
 * have been saved: logging it again would add a second shipment and bill. `planItems` names a plan order
 * whose form is closed.
 */
export function orderFailureText(serverError: string | null, planItems: string | null): string {
  if (serverError !== null && planItems === null) return serverError
  const order = planItems === null ? "This order" : `The order from the plan (${planItems})`
  return serverError === null
    ? `${order} may not have been saved. No answer came back. Refresh the page and check before logging it again.`
    : `${order} was not saved. ${serverError}`
}

/**
 * A typed amount as digits, with a minus in front when it is below zero. One that is not clear stays as it is, for the
 * save to refuse.
 */
export function rupiahText(typed: string): string {
  const amount = typed.trim().replace(/^([-−]?)\s*rp\.?\s*/i, "$1").replace(/^[-−]\s*/, "-")
  const isNegative = amount.startsWith("-")
  const digits = isNegative ? amount.slice(1) : amount
  const value = digits === "" ? NaN : parseWhole(digits)
  if (Number.isNaN(value)) return amount
  return isNegative && value > 0 ? `-${value}` : String(value)
}
