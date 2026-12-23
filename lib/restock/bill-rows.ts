/** What a bill says before its row is opened. Pure. */
import { freightCheck } from "./plan-bills"
import { unpaidByForwarder, type ForwarderTotal, type Payment } from "./plan-money"
import type { RestockPlanData } from "./plan-query"
import { BILL_KIND, gapAmount, isRestNote, millions, pocketMark } from "./plan-text"
import { billsNow, uncountedBills } from "./plan-view"

type Items = { sku: string; quantity: number }[]
type Names = Record<string, string>

/** A name with fewer words than this in common is not one product in two colours: "CerviCloud Pillow", "CerviCloud Case". */
const SHARED_WORDS = 2

/** "CalmiCloud Earplug Blue 300 and White 300": what follows in another colour does not repeat the name. */
export function goodsText(items: Items, names: Names): string {
  const groups: { words: string[]; shared: number; texts: string[] }[] = []
  for (const { sku, quantity } of items) {
    const words = (names[sku] ?? sku).split(" ")
    const count = quantity.toLocaleString("id-ID")
    const last = groups.at(-1)
    const differs = last ? words.findIndex((word, i) => word !== last.words[i]) : -1
    const isColour = last !== undefined && differs >= SHARED_WORDS && last.words.length > differs && (last.texts.length === 1 || differs === last.shared)
    if (isColour) {
      last.shared = differs
      last.texts.push(`${words.slice(differs).join(" ")} ${count}`)
    } else {
      groups.push({ words, shared: 0, texts: [`${words.join(" ")} ${count}`] })
    }
  }
  return groups.map(({ texts }) => (texts.length === 1 ? texts[0] : `${texts.slice(0, -1).join(", ")} and ${texts.at(-1)}`)).join(", ")
}

/** "Freight, CerviCloud Pillow 90" */
export function billTitle({ kind, note }: Pick<Payment, "kind" | "note">, shipment: { items: Items } | undefined, names: Names): string {
  // The note of a rest names its goods itself.
  if (kind === "other" && note?.startsWith("Rest of ")) return note
  const what = kind === "other" ? note ?? BILL_KIND.other : BILL_KIND[kind]
  const goods = shipment ? goodsText(shipment.items, names) : kind === "other" ? null : note
  return goods ? `${what}, ${goods}` : what
}

export type RowStatus = { text: string; tone: "bad" | "warn" | "plain" }
/** `needsLook`: something is wrong that he can put right. */
type BillStatus = RowStatus & { needsLook: boolean }

/** The one thing to say of a bill besides its amount and day: the first that is true, the most urgent first. */
export function billStatus(
  payment: Payment, { notUpdated, balance, shipments, productRows: rows, freightRates: rates, names, settings }: RestockPlanData, today: string,
): BillStatus | null {
  const wrong = (text: string): BillStatus => ({ text, tone: "warn", needsLook: true })
  const isPocket = balance?.source === "pocket"
  if (isPocket && pocketMark(payment, balance.expensesThrough, today).hint) return wrong("May be counted twice")
  if (payment.kind === "freight" && payment.boxes?.length === 0) return wrong("Type the boxes again")
  const old = notUpdated[payment.id]
  if (old) return wrong(old.checkPaid ? "Check the amount" : "Amount not up to date")
  // Its difference is being dealt with.
  if (payment.isDisputed) return { text: "Waiting for a corrected invoice", tone: "warn", needsLook: false }
  if (payment.kind === "freight") {
    const goods = payment.batchId === null ? undefined : shipments[payment.batchId]
    const { gap } = freightCheck(payment, goods, settings.default_forwarder, { rows, rates, names })
    if (gap !== null) return wrong(`Billed ${gapAmount(gap)}`)
  }
  if (isPocket && payment.paidOn !== null && payment.pocketTick !== null) return { text: "Set by hand", tone: "plain", needsLook: false }
  return payment.isEstimate ? { text: "Estimate", tone: "plain", needsLook: false } : null
}

/** Whether a bill in the list needs a look, or has no amount. */
export const billsNeedLook = (plan: RestockPlanData, today: string): boolean =>
  uncountedBills(plan) > 0 || plan.payments.some((payment) => billStatus(payment, plan, today)?.needsLook)

/** What goes on in the parts of a row, which may be closed. */
export type Work = { error: boolean; saving: boolean; unsaved: boolean }

/** `parts` with what one of them says now. An idle one is left out, and nothing new gives the same object back. */
export function withWork(parts: Record<string, Work>, id: string, work: Work | null): Record<string, Work> {
  if (work && (work.error || work.saving || work.unsaved)) return { ...parts, [id]: work }
  return id in parts ? Object.fromEntries(Object.entries(parts).filter(([other]) => other !== id)) : parts
}

/** All the parts as one, for what is around them. */
export const joinWork = (work: Work[]): Work => ({
  error: work.some(({ error }) => error), saving: work.some(({ saving }) => saving), unsaved: work.some(({ unsaved }) => unsaved),
})

/** What he did in a row comes before what is known of it: closed, nothing else would show it. */
export function rowStatus(work: Work[], status: RowStatus | null): RowStatus | null {
  const { error, saving, unsaved } = joinWork(work)
  if (error) return { text: "Could not be saved", tone: "bad" }
  if (saving) return { text: "Saving…", tone: "plain" }
  if (unsaved) return { text: "Not saved yet", tone: "warn" }
  return status
}

/** To pay, the first due on top, and paid, the last one on top. */
export function billList(payments: Payment[]): { unpaid: Payment[]; paid: Payment[] } {
  return {
    unpaid: payments.filter(({ paidOn }) => paidOn === null).sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
    paid: payments.filter(({ paidOn }) => paidOn !== null).sort((a, b) => b.paidOn!.localeCompare(a.paidOn!)),
  }
}

/** What the totals leave out. Null when they are complete. */
export function uncountedText(plan: Parameters<typeof uncountedBills>[0]): string | null {
  const count = uncountedBills(plan)
  return count === 0 ? null : `${count} ${count === 1 ? "bill" : "bills"} without an amount`
}

/**
 * What each forwarder is still owed, the most first. The rest of a freight bill that was paid in part is a bill of its
 * own that names no forwarder: it is owed to the one of that bill, as far as it is known.
 */
export function unpaidFreight({ payments, recentlyInBalance }: Pick<RestockPlanData, "payments" | "recentlyInBalance">): ForwarderTotal[] {
  const paid = [...payments, ...recentlyInBalance].filter(({ kind, paidOn }) => kind === "freight" && paidOn !== null)
  return unpaidByForwarder(payments.map((payment) => {
    if (payment.kind !== "other" || !isRestNote(payment.note, "freight")) return payment
    const forwarder = paid.find(({ batchId }) => batchId !== null && batchId === payment.batchId)?.forwarder ?? null
    return { ...payment, kind: "freight", forwarder }
  }))
}

/** The line above the bills. Null when none is to pay. */
export function billTotalsText(plan: Pick<RestockPlanData, "payments" | "recentlyInBalance" | "balance">, today: string): string | null {
  const { payments, balance } = plan
  const { due, later } = billsNow(payments, today, balance?.source ?? null)
  if (due.count + later.count === 0) return null
  const freight = unpaidFreight(plan).map(({ forwarder, amount }) => `${forwarder ?? "forwarder not known"} ${millions(amount)}`)
  return [
    due.count > 0 ? `Due now ${millions(due.amount)}` : "Nothing due now",
    later.count > 0 && `Due later ${millions(later.amount)}`,
    freight.length > 0 && `Unpaid freight: ${freight.join(", ")}`,
  ].filter(Boolean).join(" · ")
}
