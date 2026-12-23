/** The top of the Plan tab: the one answer, and a line for each product. Pure. */
import { addDays, daysInclusive } from "@/lib/grow/dates"
import { expectedArrival } from "@/lib/grow/forecast"

import {
  explainOrders, freeMoney, LAST_ORDER_DAY, orderDates, shortfall, stockoutsWithoutOrders,
  type CashMove, type OrderReason, type PlanInput, type PlannedOrder, type PlanProduct, type PlanResult,
} from "./plan"
import type { OtherProduct, WhyNoOrders } from "./other-products"
import type { BalanceSource } from "./plan-money"
import type { RestockPlanData } from "./plan-query"
import { accountName, dayText, itemsText, millions, monthText, reasonText, slowText, stockoutText } from "./plan-text"
import { landsOn, shownStockouts, type ShownStockout } from "./plan-view"
import type { DeliveredGoods } from "./shipping-legs"

/** A product that lasts no longer than this is shown in red. */
const URGENT_DAYS = 30
/** A month's name needs this much of the line, in percent. */
const LABEL_ROOM = 8

/** Places and widths are percentages of the line, which is `LAST_ORDER_DAY` days long. `to` is null when nothing ends it. */
export type Span = Pick<ShownStockout, "from" | "to"> & { start: number; width: number }
/**
 * `index` counts in the plan's orders. `late`: the shipment is overdue, so its date is a guess. `delivered`: the forwarder
 * has brought it, and it only waits to be received. It keeps the plan's date.
 */
export type Mark = { date: string; quantity: number; at: number; index?: number; late?: boolean; delivered?: boolean }
export type TimelineRow = {
  sku: string; name: string; stock: number
  /** How long the stock and the goods on their way last without the planned orders. 0: out now, null: longer than the plan looks. */
  daysLeft: number | null
  gaps: Span[]
  /** Only goods that are already on their way. */
  arrivals: Mark[]
  orders: Mark[]
  /** Without sales nothing says how long the stock lasts: no gaps, no days left. Null for a product that sells. */
  unsold: OtherProduct["history"] | null
  /** How much of the line, from its start, an unsold product has no stock. */
  empty: number
  /** For a product the plan does not order. */
  whyNot: WhyNoOrders | null
}

const percent = (days: number) => (days / LAST_ORDER_DAY) * 100
const toDay = (at: number) => Math.round((at / 100) * LAST_ORDER_DAY)
const daysUntil = (today: string, date: string) => daysInclusive(today, date) - 1

/** When a product's shipments land in the plan. */
function arrivalsOf({ sku, incoming }: Pick<PlanProduct, "sku" | "incoming">, { today, leadDays }: PlanInput, delivered: DeliveredGoods[]): Mark[] {
  const landing: Mark[] = []
  // The plan knows a shipment only by its day and quantity, and works out that day in the same way.
  const waiting = delivered.filter((goods) => goods.sku === sku)
    .map(({ orderDate, quantity }) => ({ date: expectedArrival(orderDate, leadDays, today).expected, quantity }))
  for (const { quantity, late, ...due } of incoming) {
    if (quantity <= 0) continue
    const date = landsOn(due.date, today)
    const found = waiting.findIndex((goods) => goods.date === due.date && goods.quantity === quantity)
    if (found >= 0) waiting.splice(found, 1)
    const state = found >= 0 ? { delivered: true } : { late }
    const same = landing.find((other) => other.date === date && Boolean(other.late) === Boolean(state.late) && other.delivered === state.delivered)
    if (same) same.quantity += quantity
    else landing.push({ date, quantity, at: percent(daysUntil(today, date)), ...state })
  }
  return landing.sort((a, b) => a.at - b.at)
}

/** Days until a product runs out if none of its orders is placed. Its first one is there to fill that gap. */
function daysWithout(input: PlanInput, result: PlanResult, sku: string): number | null {
  const first = result.orders.find((order) => order.sku === sku)
  const on = first && explainOrders(input, { ...result, orders: [first] })[0].runsOutOn
  return on ? daysUntil(input.today, on) : null
}

/**
 * The product that runs out first is on top, those without sales are last. `others` are the ones the plan does not order.
 * `delivered` changes only what the row says of those goods.
 */
export function timeline(input: PlanInput, result: PlanResult, others: OtherProduct[] = [], delivered: DeliveredGoods[] = []): TimelineRow[] {
  const { today, products } = input
  const stockouts = [
    ...shownStockouts(input, result),
    ...shownStockouts({ today, products: others }, { orders: [], stockouts: stockoutsWithoutOrders(input, others) }),
  ]
  const rowOf = (product: PlanProduct | OtherProduct): TimelineRow => {
    const { sku, name, stock } = product
    const [unsold, whyNot] = "whyNot" in product ? [product.dailySales > 0 ? null : product.history, product.whyNot] : [null, null]
    const arrivals = arrivalsOf(product, input, delivered)
    if (unsold) {
      const empty = stock > 0 ? 0 : Math.min(100, arrivals.at(0)?.at ?? 100)
      return { sku, name, stock, daysLeft: null, gaps: [], arrivals, orders: [], unsold, empty, whyNot }
    }
    const gaps: Span[] = stockouts.filter((gap) => gap.sku === sku).map(({ from, to }) => {
      const day = daysUntil(today, from)
      // The plan counts stock from tomorrow on, but an empty shelf is empty today.
      const start = percent(stock === 0 && day === 1 ? 0 : day)
      const end = to === null ? 100 : Math.min(100, percent(daysUntil(today, to) + 1))
      return { from, to, start, width: end - start }
    })
    const isOut = stock === 0
    // Goods that land tomorrow leave no gap in the plan, only today's.
    if (isOut && gaps.at(0)?.start !== 0) gaps.unshift({ from: today, to: today, start: 0, width: percent(1) })
    const lasts = [gaps.length > 0 ? daysUntil(today, gaps[0].from) : null, daysWithout(input, result, sku)].filter((days) => days !== null)
    return {
      sku, name, stock, gaps,
      daysLeft: isOut ? 0 : lasts.length > 0 ? Math.min(...lasts) : null,
      arrivals, unsold, empty: 0, whyNot,
      orders: result.orders.flatMap(({ date, quantity, ...order }, index) =>
        order.sku === sku ? [{ date, quantity, at: percent(daysUntil(today, date)), index }] : []),
    }
  }
  const days = ({ daysLeft, unsold }: TimelineRow) => daysLeft ?? (unsold ? Infinity : Number.MAX_SAFE_INTEGER)
  const rows = [...products, ...others].map(rowOf)
  // Two without an end are not a number apart.
  return rows.sort((a, b) => (days(a) === days(b) ? a.name.localeCompare(b.name) : days(a) - days(b)))
}

/** Where each month begins. The rest of this month is named only when its label has room before the next. */
export function timelineMonths(today: string): { label: string; at: number }[] {
  const months: { label: string; at: number }[] = []
  for (let day = 0; percent(day) <= 100 - LABEL_ROOM; day++) {
    const date = addDays(today, day)
    if (day === 0 || date.endsWith("-01")) months.push({ label: monthText(date.slice(0, 7)), at: percent(day) })
  }
  return months.length > 1 && months[1].at < LABEL_ROOM ? months.slice(1) : months
}

export const isUrgent = ({ daysLeft }: TimelineRow): boolean => daysLeft !== null && daysLeft <= URGENT_DAYS

const daysText = (days: number) => `${days} ${days === 1 ? "day" : "days"} left`
const isDueToday = ({ orders }: TimelineRow, today: string) => orders.at(0)?.date === today

/** "Covered" is only for a product that needs no order. */
export function statusText(row: TimelineRow, today: string): string {
  const { daysLeft, orders, stock, unsold } = row
  if (unsold) return stock > 0 ? "In stock" : unsold === "new" ? "Not in stock yet" : "Out now"
  if (isDueToday(row, today)) return daysLeft === 0 ? "Out now, order today" : "Order today"
  if (daysLeft === null) return orders.length > 0 ? `Over ${LAST_ORDER_DAY} days left` : "Covered"
  return daysLeft === 0 ? "Out now" : daysText(daysLeft)
}

const count = (quantity: number) => quantity.toLocaleString("id-ID")
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
const landsText = ({ quantity, date, late, delivered }: Mark, today: string) =>
  `${count(quantity)} ${delivered ? "delivered, not received yet" : `${late ? "late, maybe" : "arrive"} ${dayText(date, today)}`}`
const orderText = ({ quantity, date }: Mark, today: string) => `order ${count(quantity)} ${date === today ? "today" : `on ${dayText(date, today)}`}`

const noSales = ({ unsold }: TimelineRow) => `no ${unsold === "sold" ? "recent sales" : "sales yet"}`

/** The stretch of the line that a day is in. `from` and `end` count from today; `end` is the first day after it. `isOpen`: it goes on past the line. */
function stretchAt({ gaps }: TimelineRow, day: number) {
  // The drawn places, not the dates: the first gap may begin a day before the plan's.
  const spans = gaps.map(({ start, width, to }) => ({ from: toDay(start), end: toDay(start + width), to }))
  // One that starts where the line ends has no width, but it is there.
  const gap = spans.find(({ from, end }) => day >= from && (day < end || from === LAST_ORDER_DAY))
  if (gap) return { isOut: true, isOpen: gap.to === null, ...gap }
  return {
    isOut: false,
    isOpen: !spans.some(({ from }) => from > day),
    from: Math.max(0, ...spans.filter(({ end }) => end <= day).map(({ end }) => end)),
    end: Math.min(LAST_ORDER_DAY, ...spans.filter(({ from }) => from > day).map(({ from }) => from)),
    to: null,
  }
}

/**
 * What the line shows at a place, `day` days from its start: the marks within `reach` days, else the stretch.
 * Without a reach the marks are left out. The day that comes back is the mark's own, if there is just one.
 */
export function timelineAt(row: TimelineRow, day: number, today: string, reach?: number): { day: number; date: string; lines: string[] } {
  const endsOut = row.gaps.some(({ start }) => toDay(start) === LAST_ORDER_DAY)
  const on = Math.min(endsOut ? LAST_ORDER_DAY : LAST_ORDER_DAY - 1, Math.max(0, Math.floor(day)))
  const date = addDays(today, on)
  const near = ({ at }: Mark) => at <= 100 && reach !== undefined && Math.abs((at / 100) * LAST_ORDER_DAY - day) <= reach
  const marks = [
    ...row.arrivals.filter(near).map((mark) => ({ mark, text: landsText(mark, today) })),
    ...row.orders.filter(near).map((mark) => ({ mark, text: capital(orderText(mark, today)) })),
  ].sort((a, b) => a.mark.at - b.mark.at)
  if (marks.length > 0) {
    const { at, date: markDate } = marks[0].mark
    const isOneDay = marks.every(({ mark }) => mark.date === markDate)
    return { ...(isOneDay ? { day: toDay(at), date: markDate } : { day, date }), lines: marks.map(({ text }) => text) }
  }

  if (row.unsold) {
    const from = toDay(row.empty)
    if (on < from) return { day, date, lines: [row.unsold === "new" ? "Not in stock yet" : "Out of stock"] }
    return { day, date, lines: [`In stock${from > 0 ? ` from ${dayText(addDays(today, from), today)}` : ""}, ${noSales(row)}`] }
  }
  const { isOut, isOpen, from, end, to } = stretchAt(row, on)
  const first = dayText(addDays(today, from), today)
  if (isOut && isOpen) return { day, date, lines: [`Out of stock from ${first} on`] }
  const last = isOut && to !== null ? to : addDays(today, end - 1)
  const days = daysInclusive(addDays(today, from), last)
  const range = days === 1 ? first : `${first} to ${dayText(last, today)}`
  if (isOut) return { day, date, lines: [`Out of stock, ${range} (${days} ${days === 1 ? "day" : "days"})`] }
  return { day, date, lines: [`In stock, ${range}${isOpen ? " or longer" : ""}`] }
}

/** "25 in stock · 300 arrive Jan 13 · order 300 on Feb 22" */
export function rowNote(row: TimelineRow, today: string): string {
  const { stock, daysLeft, arrivals, orders } = row
  const next = orders.at(0)
  // Else the status says it.
  const lasts = isDueToday(row, today) && daysLeft ? `, ${daysText(daysLeft)}` : ""
  return [
    `${count(stock)} in stock${lasts}`,
    ...arrivals.map((arrival) => landsText(arrival, today)),
    ...(next ? [orderText(next, today)] : []),
    ...(row.unsold ? [noSales(row)] : []),
  ].join(" · ")
}

export const arrivalText = ({ quantity, date, late, delivered }: Mark, today: string): string =>
  delivered ? `${count(quantity)} are delivered, not received yet.` : late ? `${count(quantity)} are late. ${dayText(date, today)} is only a guess.` : `${count(quantity)} arrive around ${dayText(date, today)}.`

/** When a shipment lands, on the same day as in the plan. Null without a plan: another way to count would give another day. */
export function shipmentArrivalText(orderDate: string, plan: Pick<RestockPlanData, "input"> | null | undefined): string | null {
  if (!plan?.input) return null
  const { today, leadDays } = plan.input
  const { expected, late } = expectedArrival(orderDate, leadDays, today)
  const on = dayText(landsOn(expected, today), today)
  return late ? `late, ${on} is only a guess` : `arrives around ${on}`
}

/** Every time a product is out, also for whoever cannot see the line. `earliest`: see `stockoutText`. */
export function outTexts({ daysLeft, gaps, orders, stock, unsold }: TimelineRow, today: string, earliest: string | null): string[] {
  if (unsold) {
    const now = stock > 0 ? "In stock" : unsold === "new" ? "Not in stock yet" : "Out of stock"
    const [what, it] = [unsold === "sold" ? "recent sales" : "sales", stock > 0 || unsold === "new" ? "it" : "new goods"]
    return [`${now}. Without ${what}, nobody can say how long ${it} will last.`]
  }
  if (gaps.length > 0) {
    return gaps.map((gap) => (gap.to === today ? "Out now. The next goods land tomorrow." : stockoutText(gap, today, earliest)))
  }
  const lasts = `In stock for the next ${LAST_ORDER_DAY} days`
  if (orders.length === 0) return [`${lasts}.`]
  return [`${lasts} with the planned orders.${daysLeft === null ? "" : ` Without them, ${daysText(daysLeft)}.`}`]
}

/** What the bills alone do to the balance: how low it gets, when, and what helps. */
function shortageText(short: CashMove, { today, balance, minBalance }: PlanInput, source: BalanceSource): string {
  const isPocket = source === "pocket"
  const account = isPocket ? "pocket" : accountName(source)
  const lowest = minBalance - short.amount
  const day = short.date === today ? "today" : `on ${dayText(short.date, today)}`
  const floor = lowest < 0 ? "" : `, below the ${millions(minBalance)} to keep`
  // Else it is that low already, whatever the bills.
  if (short.amount <= minBalance - balance + 1) return `The ${account} is at ${millions(lowest)} ${day}${floor}. The next money fills it first.`
  const help = lowest >= 0 ? ", but it can pay them." : isPocket ? ". Ask finance how to pay them." : ". Top up to pay them."
  return `Bills take the ${account} to ${millions(lowest)} ${day}${floor}${help}`
}

/** The closure that keeps an order from being placed today, with any that follows before a day to order. */
function closureNow({ today, closures, stopDaysBefore }: PlanInput): { start: string; end: string } | null {
  return closures
    .filter(({ kind }) => kind === "supplier_closed")
    .sort((a, b) => a.start.localeCompare(b.start))
    .reduce<{ start: string; end: string } | null>((now, { start, end }) => {
      const nextDay = now ? addDays(now.end, 1) : today
      return addDays(start, -stopDaysBefore) <= nextDay && nextDay <= end ? { start: now?.start ?? start, end } : now
    }, null)
}

/** Until when there is no money at all, if that is why the first order is not placed sooner. Else null: there is some, but too little. */
function noMoneyText(input: PlanInput, first: string): string | null {
  const { today } = input
  const free = freeMoney(input)?.date
  // The first day to order from then on. A later one, when the factory is closed on that day.
  if (free === undefined || free <= today || orderDates(input).find((date) => date >= free) !== first) return null
  return `There is no money for an order until ${dayText(free, today)}${free === first ? "" : ", when the factory is closed"}.`
}

/** Why the first orders of the plan are not placed today. */
function waitText(input: PlanInput, waits: OrderReason["waitingFor"][], first: string): string {
  const { today } = input
  const closed = closureNow(input)
  if (closed) {
    const until = dayText(closed.end, today)
    const text = closed.start <= today
      ? `The factory is closed until ${until}.`
      : `The factory takes no new orders before it closes on ${dayText(closed.start, today)}. It is closed until ${until}.`
    // An order on the first day after it waits for nothing else.
    return first > addDays(closed.end, 1) && waits.includes("money")
      ? `${text} ${noMoneyText(input, first) ?? "After that, the next order waits for enough money."}`
      : text
  }
  if (waits.includes("money")) return noMoneyText(input, first) ?? "There is not enough money for it sooner."
  return waits.includes("factory") ? "It waits for the factory to reopen." : "An earlier order would not help."
}

/** The plan counts stock from tomorrow on. */
const isOutNow = ({ today, products }: PlanInput, sku: string, runsOutOn: string | null): boolean =>
  runsOutOn === addDays(today, 1) && products.some((product) => product.sku === sku && product.stock === 0)

type RunOut = { on: string | null; isSlow: boolean }

/** When each order's product would run out without it. `isSlow`: that soon only if shipping is slow, which the plan is made for too. */
function runOuts(input: PlanInput, result: PlanResult, reasons = explainOrders(input, result)): RunOut[] {
  const slow = explainOrders({ ...input, leadDays: input.slowLeadDays }, result)
  return reasons.map(({ runsOutOn: on }, i) => {
    const slowOn = slow[i].runsOutOn
    return slowOn !== null && (on === null || slowOn < on) ? { on: slowOn, isSlow: true } : { on, isSlow: false }
  })
}

/** Why each order of the plan is placed. */
export function orderReasons(input: PlanInput, result: PlanResult): string[] {
  const dates = orderDates(input)
  const reasons = explainOrders(input, result)
  return runOuts(input, result, reasons).map(({ on, isSlow }, i) => {
    const { date, sku } = result.orders[i]
    return isSlow && on !== null
      ? slowText(input.slowLeadDays, "stock", on, reasons[i].waitingFor)
      : reasonText(reasons[i], dates.find((later) => later > date) ?? null, isOutNow(input, sku, on))
  })
}

/** The most pressing of the first `count` orders. Null when nothing says so. */
function pressingText(input: PlanInput, result: PlanResult, count: number, names: Record<string, string>): string | null {
  const first = runOuts(input, result).slice(0, count)
    .flatMap(({ on, isSlow }, i) => (on === null ? [] : [{ on, isSlow, sku: result.orders[i].sku }]))
    .sort((a, b) => a.on.localeCompare(b.on))
    .at(0)
  if (!first) return null
  const { on, isSlow, sku } = first
  const name = names[sku] ?? sku
  if (isSlow) return slowText(input.slowLeadDays, name, on)
  return `${name} ${isOutNow(input, sku, on) ? "is out of stock" : `runs out ${dayText(on, input.today)}`}.`
}

export type PlanAnswer = { title: string; why: string | null; tone: "act" | "wait" | "ok" }

function orderAnswer(input: PlanInput, suggested: PlanResult, source: BalanceSource, names: Record<string, string>): PlanAnswer {
  const { today, products } = input
  const first = suggested.orders.at(0)?.date
  if (first === undefined) {
    if (products.length === 0) return { title: "No product can be planned yet", why: "Choose products in Settings, or see below what is missing.", tone: "act" }
    return shownStockouts(input, suggested).length === 0
      ? { title: `Nothing to order in the next ${LAST_ORDER_DAY} days`, why: "Your stock and the shipments on the way last long enough.", tone: "ok" }
      : {
          title: `No order fits in the next ${LAST_ORDER_DAY} days`,
          why: `The ${accountName(source)} cannot pay for one in time, or it would save too little to be worth it.`,
          tone: "wait",
        }
  }
  const orders: PlannedOrder[] = suggested.orders.filter(({ date }) => date === first)
  if (first === today) {
    return {
      title: `Order today: ${itemsText(orders, names)}`,
      why: pressingText(input, suggested, orders.length, names),
      tone: "act",
    }
  }
  return {
    title: `Don't order now. Next order: ${dayText(first, today)}`,
    why: waitText(input, explainOrders(input, suggested).slice(0, orders.length).map(({ waitingFor }) => waitingFor), first),
    tone: "wait",
  }
}

export type OrderDay = {
  title: string
  orders: { sku: string; name: string; quantity: number; supplierAmount: number }[]
  /** For the supplier, all of them together. */
  supplierAmount: number
  /** The order day after it, in one line. */
  then: string | null
}

/** What to order on the next order day, which the answer above only gives as a date. Null without one. */
export function nextOrderDay(suggested: PlanResult | null, names: Record<string, string>, today: string): OrderDay | null {
  const days = [...new Set(suggested?.orders.map(({ date }) => date))]
  if (!suggested || days.length === 0) return null
  const on = (day: string) => suggested.orders.filter(({ date }) => date === day)
  const orders = on(days[0]).map(({ sku, quantity, supplierAmount }) => ({ sku, name: names[sku] ?? sku, quantity, supplierAmount }))
  return {
    title: days[0] === today ? "Order today" : `Order on ${dayText(days[0], today)}`,
    orders,
    supplierAmount: orders.reduce((sum, order) => sum + order.supplierAmount, 0),
    then: days.length > 1 ? `Then ${dayText(days[1], today)}: ${itemsText(on(days[1]), names)}` : null,
  }
}

/** Whether to order today, else when, and one reason. Bills that cannot be paid are always that reason. */
export function planAnswer(
  { input, suggested, balance, names, settings }: Pick<RestockPlanData, "input" | "suggested" | "balance" | "names"> & {
    settings: Pick<RestockPlanData["settings"], "manual_balance_on">
  },
): PlanAnswer {
  if (!input || !suggested) {
    return {
      title: "Enter the stock account balance to get order dates",
      why: settings.manual_balance_on === null ? null : "The last balance you typed is more than 7 days old.",
      tone: "act",
    }
  }
  const source = balance?.source ?? null
  const answer = orderAnswer(input, suggested, source, names)
  const short = shortfall(input)
  if (!short) return answer
  return { ...answer, why: shortageText(short, input, source), tone: answer.tone === "ok" ? "wait" : answer.tone }
}
