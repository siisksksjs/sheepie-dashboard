/** Which money the restock plan may use. Pure: the time is always passed in. */
import { addDays, daysInclusive } from "@/lib/grow/dates"

import type { PackedBox } from "./freight"
import type { CashMove } from "./plan"

export type Payment = {
  id: string; batchId: string | null; kind: "supplier" | "packaging" | "freight" | "other"
  invoice: string | null; amount: number; dueOn: string; paidOn: string | null
  /** Each balance has its own marks: see `isTakenOff`. This one is for the typed balance. */
  inBalanceAt: string | null
  /** For finance's balance: the expense the sync found, and the owner's own word over it. */
  expenseRef: string | null; pocketTick: boolean | null
  isEstimate: boolean; note: string | null
  /** The last four belong to freight only. `expectedAmount` is what the rates and boxes give. */
  forwarder: string | null; expectedAmount: number | null; isDisputed: boolean
  /** Empty: some were typed, but the pieces changed since, so they are to be typed again. */
  boxes: PackedBox[] | null
}
/** The finance team's Restock pocket, as last read at `readAt`. */
export type PocketReading = {
  amount: number; sharePercent: number; readAt: string
  incomeThrough: string; expensesThrough: string
  /** Finance uploaded a file after it last wrote this balance. */
  isBeforeUpload: boolean
  /** Finance changed its settings after it last wrote this balance, so no paid bill was looked for in its expenses. */
  isBeforeSettings: boolean
  /** `nextSplitAmount` is what finance has counted so far for the money that comes on `nextSplitOn`. */
  nextSplitOn: string; nextSplitAmount: number
  /** What all of finance's pockets hold together. */
  cashNow: number
}
export type ChosenBalance =
  | { source: "pocket"; amount: number; expensesThrough: string }
  | { source: "manual"; amount: number; asOf: string }
  | null
/** Null when there is no usable balance. The page then shows the marks of the typed one. */
export type BalanceSource = NonNullable<ChosenBalance>["source"] | null

/** Spending that reaches less far than this leaves the pocket too high. Old income only leaves it too low. */
export const POCKET_FRESH_DAYS = 7
const MANUAL_FRESH_DAYS = 7
/** Finance is read every morning. After this long, one reading is missing. */
const READING_FRESH_MS = 26 * 3_600_000
/** Finance may enter a payment this much later than it was made. */
const MATCH_DAYS = 7

type MatchPayment = Pick<Payment, "id" | "amount" | "paidOn" | "expenseRef" | "pocketTick">
/** One Restock account's total of one day. */
type Expense = { ref: string; date: string; total: number }
type Match = { paymentId: string; expenseRef: string }
export type DayRange = { from: string; to: string }

const daysFrom = (start: string, end: string) => daysInclusive(start, end) - 1
const monthStart = (date: string) => `${date.slice(0, 7)}-01`

/** Whether a new reading is due, whatever this one holds. */
export const isOldReading = (pocket: PocketReading | null, now: Date): boolean =>
  pocket !== null && now.getTime() - Date.parse(pocket.readAt) > READING_FRESH_MS

/**
 * Finance's balance while its expenses are recent, else a recent typed one, else none: an old one would mislead the
 * plan. When finance last wrote its balance says nothing: it only writes when a number changed.
 */
export function pickBalance(input: {
  today: string
  pocket: PocketReading | null
  manual: { amount: number; on: string } | null
}): ChosenBalance {
  const { today, pocket, manual } = input
  if (pocket && daysFrom(pocket.expensesThrough, today) <= POCKET_FRESH_DAYS) {
    return { source: "pocket", amount: pocket.amount, expensesThrough: pocket.expensesThrough }
  }
  if (manual && daysFrom(manual.on, today) <= MANUAL_FRESH_DAYS) return { source: "manual", amount: manual.amount, asOf: manual.on }
  return null
}

/**
 * What a payment takes from the balance. While a bill waits for a corrected invoice, the higher of the billed
 * and the calculated amount: the difference is not spare money.
 */
export const reservedAmount = ({ amount, expectedAmount, isDisputed }: Pick<Payment, "amount" | "expectedAmount" | "isDisputed">): number =>
  isDisputed ? Math.max(amount, expectedAmount ?? 0) : amount

/** How far a bill is from what was calculated, in rupiah, once that is over 5%. Null when it is close enough or nothing is known. */
export function billGap(billed: number, calculated: number | null): number | null {
  const gap = calculated === null ? 0 : billed - calculated
  // Times 20 rather than 0.05, so that exactly 5% is not lost to rounding.
  return calculated !== null && Math.abs(gap) * 20 > calculated ? gap : null
}

/** `amount` counts a disputed bill at the higher of its two amounts. */
export type ForwarderTotal = { forwarder: string | null; amount: number; count: number; disputed: number; estimates: number }

/** The freight not paid yet, the most first. */
export function unpaidByForwarder(payments: Payment[]): ForwarderTotal[] {
  const totals = new Map<string | null, ForwarderTotal>()
  for (const payment of payments) {
    if (payment.kind !== "freight" || payment.paidOn !== null) continue
    const { forwarder } = payment
    const total = totals.get(forwarder) ?? { forwarder, amount: 0, count: 0, disputed: 0, estimates: 0 }
    totals.set(forwarder, {
      forwarder,
      amount: total.amount + reservedAmount(payment),
      count: total.count + 1,
      disputed: total.disputed + (payment.isDisputed ? 1 : 0),
      estimates: total.estimates + (payment.isEstimate && !payment.isDisputed ? 1 : 0),
    })
  }
  return [...totals.values()].sort((a, b) => b.amount - a.amount)
}

/** Whether the balance in use already has this payment taken off. */
export const isTakenOff = (
  { inBalanceAt, expenseRef, pocketTick }: Pick<Payment, "inBalanceAt" | "expenseRef" | "pocketTick">, source: BalanceSource,
): boolean => (source === "pocket" ? (pocketTick ?? expenseRef !== null) : inBalanceAt !== null)

/** The first day of finance's expenses that a reading looks at: it reads this month's file and the last. */
export const expensesReadSince = (today: string): string => monthStart(addDays(monthStart(today), -1))

/** What still has to come out of the balance. */
export function openPayments(payments: Payment[], today: string, source: BalanceSource): CashMove[] {
  return payments
    .filter((p) => !isTakenOff(p, source))
    // Paid money the balance does not show yet, and overdue bills, both leave today.
    .map((p) => ({ date: p.paidOn === null && p.dueOn > today ? p.dueOn : today, amount: reservedAmount(p) }))
}

/**
 * The payments a balance typed today counts as already taken out of it. `saveManualBalance` ticks by this
 * same rule in the database, and the form lists them first.
 */
export function tickedByBalance(payments: Payment[], today: string): Payment[] {
  return payments.filter((p) => p.inBalanceAt === null && p.paidOn !== null && p.paidOn <= today)
}

/** The first order day whose supplier payment the balance may not show. Null when there never was a balance. */
export const unpaidSince = (balance: ChosenBalance, typedOn: string | null): string | null =>
  balance?.source === "pocket" ? addDays(balance.expensesThrough, -MATCH_DAYS) : typedOn

/**
 * Of the shipments on the way, those whose supplier payment is recorded nowhere. One ordered before `since` was paid
 * before the balance, so asking would take the money out twice.
 */
export function withoutSupplierPayment<T extends { batchId: string; orderDate: string }>(
  onTheWay: T[], payments: Payment[], since: string | null,
): T[] {
  if (since === null) return []
  return onTheWay.filter(
    ({ batchId, orderDate }) =>
      orderDate >= since && !payments.some((p) => p.kind === "supplier" && p.batchId === batchId),
  )
}

/** For a typed balance: the transfers after today, within the next `days` days. */
export function upcomingTransfers(input: {
  today: string; next: string; everyDays: number; dailyIncome: number; days: number
}): CashMove[] {
  const { today, next, everyDays, dailyIncome, days } = input
  const last = addDays(today, days)
  const amount = Math.round(dailyIncome * everyDays)
  const transfers: CashMove[] = []
  // A date already reached is taken as received, but later ones keep its rhythm.
  for (let date = next; date <= last; date = addDays(date, everyDays)) {
    if (date > today) transfers.push({ date, amount })
  }
  return transfers
}


/**
 * For finance's balance: the money expected after today, within the next `days` days. On each 1st the share of the month
 * before goes in. `dailyIncome` is that share of a usual day. The next one is what finance has counted, and usual
 * days for those it has not. `missedOn`: its day has come, but the reading does not show it. It is then counted nowhere.
 */
export function expectedSplits(input: {
  today: string; pocket: PocketReading; dailyIncome: number; days: number
}): { splits: CashMove[]; missedOn: string | null } {
  const { today, pocket: { incomeThrough, nextSplitOn, nextSplitAmount }, dailyIncome, days } = input
  const last = addDays(today, days)
  const isMissed = nextSplitOn <= today
  const splits: CashMove[] = []
  if (!isMissed && nextSplitOn <= last) {
    const lastEarned = addDays(nextSplitOn, -1)
    const counted = addDays(incomeThrough, 1)
    // Days of an earlier month belong to an earlier split.
    const from = counted > monthStart(lastEarned) ? counted : monthStart(lastEarned)
    splits.push({ date: nextSplitOn, amount: nextSplitAmount + Math.round(dailyIncome * Math.max(0, daysInclusive(from, lastEarned))) })
  }
  for (let earned = nextSplitOn; ; ) {
    const date = monthStart(addDays(monthStart(earned), 31))
    if (date > last) break
    if (date > today) splits.push({ date, amount: Math.round(dailyIncome * daysFrom(earned, date)) })
    earned = date
  }
  return { splits, missedOn: isMissed ? nextSplitOn : null }
}

/** Whether an order costs more than all pockets hold together, with no new money before it. */
export const isAboveCash = (
  order: { date: string; supplierAmount: number }, { cashNow }: Pick<PocketReading, "cashNow">, nextSplitOn: string,
): boolean => order.date < nextSplitOn && order.supplierAmount > cashNow

/** The last transfer up to today, if a typed balance is older than it: the plan then counts it nowhere. */
export function missedTransfer(input: {
  balance: ChosenBalance; nextTransfer: CashMove | null; everyDays: number; today: string
}): CashMove | null {
  const { balance, nextTransfer, everyDays, today } = input
  if (balance?.source !== "manual" || !nextTransfer) return null
  const date = nextTransfer.date === today ? today : addDays(nextTransfer.date, -everyDays)
  return balance.asOf < date ? { date, amount: nextTransfer.amount } : null
}

const isWithinDays = (paidOn: string, date: string) => Math.abs(daysFrom(paidOn, date)) <= MATCH_DAYS
// Times 100 rather than 0.01, so that exactly 1% is not lost to rounding.
const isWithinPercent = (total: number, amount: number) => Math.abs(total - amount) * 100 <= amount

/** Whether two or more of these amounts together come within 1% of the total. */
function addsUp(total: number, amounts: number[], sum = 0, count = 0): boolean {
  if (count > 1 && isWithinPercent(total, sum)) return true
  const most = amounts.reduce((all, amount) => all + amount, sum)
  // Already too much, or too little even with all that are left.
  if (sum * 99 > total * 100 || most * 101 < total * 100) return false
  return amounts.some((amount, i) => addsUp(total, amounts.slice(i + 1), sum + amount, count + 1))
}

/** The pairs within 1% and 7 days that leave no doubt which bill is which expense. */
function certainPairs(payments: (MatchPayment & { paidOn: string })[], expenses: Expense[]): Match[] {
  const isTicked = new Set(payments.filter((p) => p.pocketTick === true).map((p) => p.id))
  const candidates = expenses.flatMap(({ ref: expenseRef, date, total }) => {
    const near = payments.filter((p) => isWithinDays(p.paidOn, date))
    return near
      .filter((p) => isWithinPercent(total, p.amount))
      .map((p) => ({
        paymentId: p.id,
        expenseRef,
        isSame: p.amount === total && p.paidOn === date,
        // The day's total may be other bills together, and not this one at all.
        isMixed: addsUp(total, near.filter((other) => other !== p).map((other) => other.amount)),
      }))
  })
  type Candidate = (typeof candidates)[number]
  const shares = (a: Match, b: Match) => a.paymentId === b.paymentId || a.expenseRef === b.expenseRef
  const alone = (list: Candidate[]) => list.filter((pair) => !list.some((other) => other !== pair && shares(other, pair)))

  // The same amount on the same day first. Any other pair only when nothing else is left for its bill or its expense.
  // One that the owner says is taken off may be any expense near it, so beside it even that is not certain.
  const mayBeTicked = (pair: Candidate) =>
    candidates.some((other) => other !== pair && other.expenseRef === pair.expenseRef && isTicked.has(other.paymentId))
  const same = alone(candidates.filter((pair) => pair.isSame)).filter((pair) => !pair.isMixed && !mayBeTicked(pair))
  const rest = candidates.filter((pair) => !same.some((taken) => shares(taken, pair)))
  return [...same, ...alone(rest).filter((pair) => !pair.isMixed)].map(({ paymentId, expenseRef }) => ({ paymentId, expenseRef }))
}

/**
 * The payments whose expense is no longer theirs: finance deleted, moved or lowered it, the paid date moved away from
 * it, or the owner said no. `covered` are the days whose expenses the balance contains; on any other day nothing is
 * known, so the match stays.
 */
export function goneMatches<T extends MatchPayment>(payments: T[], expenses: Expense[], covered: DayRange[]): T[] {
  const totals = new Map(expenses.map((expense) => [expense.ref, expense.total]))
  return payments.filter(({ amount, paidOn, expenseRef, pocketTick }) => {
    if (expenseRef === null) return false
    const [date] = expenseRef.split("|")
    if (pocketTick === false || paidOn === null || !isWithinDays(paidOn, date)) return true
    if (!covered.some(({ from, to }) => from <= date && date <= to)) return false
    const total = totals.get(expenseRef)
    // A higher total holds the bill and something else.
    return total === undefined || total * 100 < amount * 99
  })
}

/**
 * Pairs payments with the finance expenses that are them, so neither is counted twice. A doubtful one stays open: the
 * plan then takes it off once too often, never too little. Expenses already given to a payment are left out.
 */
export function matchPayments(payments: MatchPayment[], expenses: Expense[]): Match[] {
  const stored = new Set(payments.map((p) => p.expenseRef))
  // One the owner says is taken off gets no expense, but one of these may be its own. So it still raises a doubt.
  const unmatched = payments.flatMap((p) => (p.expenseRef === null && p.pocketTick !== false && p.paidOn !== null ? [{ ...p, paidOn: p.paidOn }] : []))
  const undecided = new Set(unmatched.filter((p) => p.pocketTick === null).map((p) => p.id))
  return certainPairs(unmatched, expenses.filter((e) => !stored.has(e.ref))).filter((match) => undecided.has(match.paymentId))
}
