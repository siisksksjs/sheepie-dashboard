/** What to buy, when and how much, with the cash at hand. Pure: the page also runs it in the browser. */
import { addDays, daysInclusive } from "@/lib/grow/dates"

import { boxFreight, type FreightBox } from "./freight"

export type Closure = {
  name: string; start: string; end: string
  kind: "supplier_closed" | "delivery_closed" | "demand"
  upliftPercent: number; confirmed: boolean
}
export type PlanProduct = {
  sku: string; name: string; stock: number; dailySales: number; profitPerUnit: number
  supplierCost: number; packagingCost: number
  freightBox: FreightBox
  cartonSize: number; minQuantity: number
  /** `late`: overdue, so its date is a guess. The plan takes it as it is. */
  incoming: { date: string; quantity: number; late?: boolean }[]
}
export type CashMove = { date: string; amount: number }
export type PlannedOrder = { date: string; sku: string; quantity: number }
export type PlanInput = {
  today: string; products: PlanProduct[]
  balance: number; minBalance: number; transfers: CashMove[]; payments: CashMove[]
  closures: Closure[]; leadDays: number; slowLeadDays: number
  targetDays: number; stopDaysBefore: number
  /** Packaging is paid this long after the order, or on landing if that is sooner. */
  packagingDays: number
  /** Freight is paid this long after landing. */
  freightDays: number
  /** An order the owner typed in. It stays in the plan even if the money is short. */
  fixed?: PlannedOrder
}
export type PlanResult = {
  orders: (PlannedOrder & {
    supplierAmount: number; arrivesOn: string
    packagingAmount: number; packagingOn: string
    freightAmount: number; freightOn: string
  })[]
  balances: { date: string; balance: number }[]
  stockouts: { sku: string; from: string; to: string; days: number }[]
  lostProfit: number
}

export const LAST_ORDER_DAY = 120
const LOSS_DAYS = 165 // losses count up to here, so that late orders still get judged
const CASH_DAYS = 225 // long enough to pay for whatever the last order brings
const TOO_EARLY_DAYS = 45 // no restock while this much would still be in stock on arrival
const ORDER_FEE = 300_000 // an extra order has to save at least this much
const QUANTITY_SPAN = 2 ** 24

/** A day counts from today, a product is its place in the input. */
type Order = { day: number; product: number; quantity: number }

type Model = {
  input: PlanInput
  dayOf: (date: string) => number
  cashMoves: Float64Array
  demand: Float64Array[]
  incoming: Float64Array[]
  /** Periods when nothing is delivered, earliest first. */
  noDelivery: Span[]
  noOrders: Span[]
}

type Span = { start: number; end: number }

function buildModel(input: PlanInput): Model {
  const dayOf = (date: string) => daysInclusive(input.today, date) - 1

  const cashMoves = new Float64Array(CASH_DAYS)
  cashMoves[0] = input.balance
  for (const { date, amount } of input.transfers) {
    const day = dayOf(date)
    if (day >= 0 && day < CASH_DAYS) cashMoves[day] += amount
  }
  for (const { date, amount } of input.payments) {
    // An overdue bill is due today. One due after the last day still has to be paid, so it counts on that day.
    cashMoves[Math.min(Math.max(0, dayOf(date)), CASH_DAYS - 1)] -= amount
  }

  const uplift = new Float64Array(LOSS_DAYS).fill(1)
  for (const closure of input.closures) {
    if (closure.kind !== "demand") continue
    const from = Math.max(0, dayOf(closure.start))
    const to = Math.min(LOSS_DAYS - 1, dayOf(closure.end))
    for (let day = from; day <= to; day++) uplift[day] *= 1 + closure.upliftPercent / 100
  }

  // Date parsing is too slow to repeat inside the search.
  const spans = (kind: Closure["kind"]): Span[] =>
    input.closures
      .filter((c) => c.kind === kind)
      .map((c) => ({ start: dayOf(c.start), end: dayOf(c.end) }))
      .sort((a, b) => a.start - b.start)

  return {
    input,
    dayOf,
    noDelivery: spans("delivery_closed"),
    noOrders: spans("supplier_closed"),
    cashMoves,
    demand: input.products.map((p) => uplift.map((factor) => p.dailySales * factor)),
    incoming: input.products.map((p) => {
      const arriving = new Float64Array(CASH_DAYS)
      for (const { date, quantity } of p.incoming) {
        // Stock is counted from tomorrow, so goods due by today land then.
        const day = Math.max(1, dayOf(date))
        if (day < CASH_DAYS) arriving[day] += quantity
      }
      return arriving
    }),
  }
}

function arrivalDay(model: Model, orderDay: number, lead: number): number {
  let day = orderDay + lead
  for (const { start, end } of model.noDelivery) if (day >= start && day <= end) day = end + 1
  return day
}

/** What an order costs and when: the goods on the order day, packaging and freight later. */
function orderBills({ input: { products, packagingDays, freightDays } }: Model, order: Order, lands: number) {
  const { supplierCost, packagingCost, freightBox } = products[order.product]
  return {
    supplier: { day: order.day, amount: order.quantity * supplierCost },
    packaging: { day: Math.min(order.day + packagingDays, lands), amount: order.quantity * packagingCost },
    freight: { day: lands + freightDays, amount: boxFreight(order.quantity, freightBox) },
  }
}

/** A typed order is exempt: it may arrive while there is still plenty of stock. */
type SimOrder = Order & { exempt?: boolean }

/** An order as the simulation sees it. */
function toSimOrder(model: Model, { date, sku, quantity }: PlannedOrder): Order {
  const product = model.input.products.findIndex((p) => p.sku === sku)
  if (product < 0) throw new Error(`No planned product with SKU ${sku}`)
  return { day: Math.max(0, model.dayOf(date)), product, quantity }
}

/**
 * The balance rule: under the minimum, and lower than with only the typed order.
 * An old shortfall may not block the plan, but no order may cause or deepen one.
 */
function breaksBalance(model: Model, cash: Float64Array, bare: Float64Array, day: number): boolean {
  return cash[day] < model.input.minBalance - 0.001 && cash[day] < bare[day] - 0.001
}

/** The account balance on each day. */
function cashFlow(model: Model, orders: SimOrder[], lead: number): Float64Array {
  const cash = model.cashMoves.slice()
  for (const order of orders) {
    const { supplier, packaging, freight } = orderBills(model, order, arrivalDay(model, order.day, lead))
    // One due after the last day is taken off on it: left out, its money would pass for free.
    for (const { day, amount } of [supplier, packaging, freight]) cash[Math.min(day, CASH_DAYS - 1)] -= amount
  }
  for (let day = 1; day < CASH_DAYS; day++) cash[day] += cash[day - 1]
  return cash
}

/**
 * One product's shelf: the profit lost while it is empty, and whether any order came too early.
 * `orders` starts with the typed one, then goes by day: of two that land together, the later one sees the earlier.
 */
function shelf(
  model: Model, product: number, orders: SimOrder[], lead: number, outDays?: number[], until = LOSS_DAYS,
) {
  const { dailySales, profitPerUnit, stock: counted } = model.input.products[product]
  const arriving = model.incoming[product].slice()
  // What lands on a checked day before the last order of that day: a logged shipment, or an order before it.
  const landsFirst = new Map<number, number>()
  for (const order of orders) {
    if (order.product !== product) continue
    const lands = arrivalDay(model, order.day, lead)
    if (lands >= CASH_DAYS) continue
    if (!order.exempt) landsFirst.set(lands, arriving[lands])
    arriving[lands] += order.quantity
  }

  let stock = Math.max(0, counted)
  let lost = 0
  let early = false
  for (let day = 1; day < until; day++) {
    const first = landsFirst.get(day)
    if (first !== undefined && stock + first > dailySales * TOO_EARLY_DAYS) early = true
    stock += arriving[day]
    const wanted = model.demand[product][day]
    const missed = Math.max(0, wanted - stock)
    stock = Math.max(0, stock - wanted)
    if (missed > 0) {
      lost += missed * profitPerUnit
      if (missed >= wanted / 2) outDays?.push(day)
    }
  }
  return { lost, early }
}

/** Plays a list of orders forward. */
function simulate(model: Model, orders: SimOrder[], lead: number) {
  const outDays: number[][] = model.input.products.map(() => [])
  const shelves = outDays.map((days, product) => shelf(model, product, orders, lead, days))
  return {
    cash: cashFlow(model, orders, lead),
    lost: shelves.reduce((sum, s) => sum + s.lost, 0),
    early: shelves.some((s) => s.early),
    outDays,
  }
}

function orderDays(model: Model): number[] {
  const { transfers, stopDaysBefore } = model.input
  const shut = model.noOrders

  const days = new Set([0, ...transfers.map((t) => model.dayOf(t.date))])
  for (const { start, end } of shut) {
    days.add(start - stopDaysBefore - 1)
    days.add(end + 1)
  }

  return [...days]
    .filter((day) => day >= 0 && day <= LAST_ORDER_DAY)
    .filter((day) => !shut.some((c) => day >= c.start - stopDaysBefore && day <= c.end))
    .sort((a, b) => a - b)
}

export function orderDates(input: PlanInput): string[] {
  return orderDays(buildModel(input)).map((day) => addDays(input.today, day))
}

/** The last day `planRestock` may place an order. */
export const lastOrderDate = (today: string) => addDays(today, LAST_ORDER_DAY)

/** Stock is followed up to this day. A stock-out that reaches it was not seen to end. */
export const lastCountedDate = (today: string) => addDays(today, LOSS_DAYS - 1)

/** When an order placed at the first chance would land. Null if none can be placed. */
export function earliestArrival(input: PlanInput): string | null {
  const model = buildModel(input)
  const first = orderDays(model).at(0)
  return first === undefined ? null : addDays(input.today, arrivalDay(model, first, input.leadDays))
}

/** The fewest whole cartons holding this many units. */
function wholeCartons(product: PlanProduct, units: number): number {
  const carton = Math.max(1, product.cartonSize)
  return Math.ceil(units / carton) * carton
}

/** The minimum, enough for the target days, and halfway, all in whole cartons. */
function quantities(product: PlanProduct, targetDays: number): number[] {
  const cartons = (units: number) => wholeCartons(product, units)
  const min = cartons(product.minQuantity)
  const target = Math.max(min, cartons(product.dailySales * targetDays))
  const half = Math.max(min, cartons((min + target) / 2))
  return [...new Set([min, half, target])].filter((q) => q > 0).sort((a, b) => a - b)
}

/**
 * A plan is a sorted list of order codes. A code packs (day, sku rank, quantity),
 * so comparing codes compares orders, and comparing plans breaks ties the same way every run.
 */
type Plan = number[]

/** The day and product of an order: a plan holds at most one order for each. */
const slotOf = (code: number) => Math.floor(code / QUANTITY_SPAN)

function withOrder(plan: Plan, code: number): Plan {
  const slot = slotOf(code)
  const next: Plan = []
  let placed = false
  for (const other of plan) {
    const otherSlot = slotOf(other)
    if (!placed && otherSlot >= slot) {
      next.push(code)
      placed = true
    }
    if (otherSlot !== slot) next.push(other)
  }
  if (!placed) next.push(code)
  return next
}

function comparePlans(a: Plan, b: Plan): number {
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}

function search(model: Model, fixed: Order | undefined): Order[] {
  const { input } = model
  const { products } = input
  const days = orderDays(model)
  const bySku = products.map((_, i) => i).sort((a, b) => (products[a].sku < products[b].sku ? -1 : 1))

  const orderOf = new Map<number, Order>()
  const codeOf = (day: number, product: number, quantity: number) =>
    (day * products.length + bySku.indexOf(product)) * QUANTITY_SPAN + quantity

  const choices: number[][] = products.map((p) => quantities(p, input.targetDays))
  const singles: { code: number; slot: number; product: number }[] = []
  for (const day of days) {
    products.forEach((_, product) => {
      if (fixed && fixed.day === day && fixed.product === product) return
      for (const quantity of choices[product]) {
        const code = codeOf(day, product, quantity)
        orderOf.set(code, { day, product, quantity })
        singles.push({ code, slot: slotOf(code), product })
      }
    })
  }

  const typed = fixed ? [{ ...fixed, exempt: true }] : []
  const toOrders = (plan: Plan) => [...typed, ...plan.map((code) => orderOf.get(code)!)]
  const bare = cashFlow(model, typed, input.leadDays)


  // A product's shelf depends only on its own orders, so each set of them is played once.
  // `with` remembers where adding an order leads, which spares building the plan to price it.
  type Shelf = { codes: Plan; lost: number; early: boolean; with: Map<number, Shelf> }
  const played = products.map(() => new Map<string, Shelf>())
  function shelfFor(product: number, codes: Plan): Shelf {
    const key = codes.join()
    let result = played[product].get(key)
    if (!result) {
      const orders = toOrders(codes)
      const usual = shelf(model, product, orders, input.leadDays)
      const slow = shelf(model, product, orders, input.slowLeadDays)
      result = { codes, lost: (usual.lost + slow.lost) / 2, early: usual.early, with: new Map() }
      played[product].set(key, result)
    }
    return result
  }
  const shelvesOf = (plan: Plan) =>
    products.map((_, product) => shelfFor(product, plan.filter((code) => orderOf.get(code)!.product === product)))

  /** What a plan loses, leaving aside whether it can be paid for. Infinity if an order comes too early. */
  function cost(shelves: Shelf[], orderCount: number): number {
    let value = ORDER_FEE * orderCount
    for (const { lost, early } of shelves) value += early ? Infinity : lost
    return value
  }

  const paid = new Map<string, boolean>()
  function affordable(plan: Plan): boolean {
    const key = plan.join()
    let value = paid.get(key)
    if (value === undefined) {
      const cash = cashFlow(model, toOrders(plan), input.leadDays)
      paid.set(key, (value = !cash.some((_, day) => breaksBalance(model, cash, bare, day))))
    }
    return value
  }

  const score = (plan: Plan) => (affordable(plan) ? cost(shelvesOf(plan), plan.length) : Infinity)

  // Different starts often reach the same plan; from there on they end the same way.
  const settled = new Map<string, { plan: Plan; score: number }>()

  /** Repeats the best single change until nothing loses less. */
  function improve(start: Plan) {
    let plan = start
    let best = score(plan)
    const path: string[] = []
    let result: { plan: Plan; score: number } | undefined
    for (;;) {
      const key = plan.join()
      result = settled.get(key)
      if (result) break
      path.push(key)

      // The plan itself, with one order dropped, or with one order made smaller.
      const bases = [plan]
      for (const code of plan) {
        const rest = plan.filter((other) => other !== code)
        bases.push(rest)
        const { day, product, quantity } = orderOf.get(code)!
        for (const smaller of choices[product]) {
          if (smaller < quantity) bases.push(withOrder(rest, codeOf(day, product, smaller)))
        }
      }

      let top = plan
      let topScore = Math.round(best)
      // Would this candidate beat the best so far? Working out the cash is the slow part, so it comes last.
      const consider = (candidate: Plan, value: number) => {
        if (value === topScore && comparePlans(candidate, top) >= 0) return
        if (!affordable(candidate)) return
        top = candidate
        topScore = value
      }
      const mayWin = (value: number) => value <= topScore && value !== Infinity

      for (const base of bases) {
        const shelves = shelvesOf(base)
        const taken = new Set(base.map(slotOf))
        const value = Math.round(cost(shelves, base.length))
        if (mayWin(value)) consider(base, value)

        for (const { code, slot, product } of singles) {
          const before = shelves[product]
          let after = before.with.get(code)
          if (!after) before.with.set(code, (after = shelfFor(product, withOrder(before.codes, code))))
          shelves[product] = after
          const value = Math.round(cost(shelves, taken.has(slot) ? base.length : base.length + 1))
          shelves[product] = before
          if (mayWin(value)) consider(withOrder(base, code), value)
        }
      }

      if (score(top) >= best - 1) {
        result = { plan, score: best }
        break
      }
      plan = top
      best = score(top)
    }
    for (const key of path) settled.set(key, result)
    return result
  }

  // Start from nothing, and from the two products that lose most per day being bought first.
  const lossPerDay = (i: number) => products[i].dailySales * products[i].profitPerUnit
  const urgent = products
    .map((_, i) => i)
    .filter((i) => !products[i].incoming.some((shipment) => shipment.quantity > 0))
    .sort((a, b) => lossPerDay(b) - lossPerDay(a) || (products[a].sku < products[b].sku ? -1 : 1))
    .slice(0, 2)

  const starts: Plan[] = [[]]
  for (const product of urgent) {
    const sizes = choices[product]
    for (const day of days.slice(0, 4)) {
      for (const quantity of [sizes[0], sizes[sizes.length - 1]]) {
        const code = codeOf(day, product, quantity)
        if (!orderOf.has(code)) continue
        const cash = cashFlow(model, toOrders([code]), input.leadDays)
        if (cash.every((value, i) => i < day || value >= input.minBalance)) starts.push([code])
      }
    }
  }

  const results = starts.map(improve)
  // Rounded, or the order the products were summed in would decide between equal plans.
  results.sort((a, b) => Math.round(a.score) - Math.round(b.score) || comparePlans(a.plan, b.plan))
  return toOrders(results[0].plan)
}

export function planRestock(input: PlanInput): PlanResult {
  const model = buildModel(input)
  const { products } = input

  const fixed = input.fixed && toSimOrder(model, input.fixed)

  const orders = search(model, fixed).sort(
    (a, b) => a.day - b.day || products[a.product].sku.localeCompare(products[b.product].sku),
  )
  const { cash, lost, outDays } = simulate(model, orders, input.leadDays)
  const date = (day: number) => addDays(input.today, day)

  const stockouts: PlanResult["stockouts"] = []
  outDays.forEach((days, i) => {
    let from = 0
    days.forEach((day, k) => {
      if (days[k - 1] !== day - 1) from = day
      if (days[k + 1] !== day + 1) {
        stockouts.push({ sku: products[i].sku, from: date(from), to: date(day), days: day - from + 1 })
      }
    })
  })
  stockouts.sort((a, b) => a.from.localeCompare(b.from) || a.sku.localeCompare(b.sku))

  return {
    orders: orders.map((order) => {
      const lands = arrivalDay(model, order.day, input.leadDays)
      const { supplier, packaging, freight } = orderBills(model, order, lands)
      return {
        date: date(order.day),
        sku: products[order.product].sku,
        quantity: order.quantity,
        arrivesOn: date(lands),
        supplierAmount: supplier.amount,
        packagingAmount: packaging.amount,
        packagingOn: date(packaging.day),
        freightAmount: freight.amount,
        freightOn: date(freight.day),
      }
    }),
    balances: Array.from(cash, (balance, day) => ({ date: date(day), balance })),
    stockouts,
    lostProfit: Math.round(lost),
  }
}

/**
 * When products run out that the plan never orders, counted as `planRestock` counts. They stay out of the plan itself:
 * their costs may not be known. Of `input` only the days and the closures matter.
 */
export function stockoutsWithoutOrders(
  input: PlanInput, products: Pick<PlanProduct, "sku" | "name" | "stock" | "dailySales" | "incoming">[],
): PlanResult["stockouts"] {
  const noCosts = { profitPerUnit: 0, supplierCost: 0, packagingCost: 0, freightBox: { cost: 0, pieces: 1, varies: true }, cartonSize: 1, minQuantity: 1 }
  const model = buildModel({ ...input, products: products.map((product) => ({ ...product, ...noCosts })) })
  const date = (day: number) => addDays(input.today, day)
  return products
    .flatMap(({ sku }, i) => {
      const outDays: number[] = []
      shelf(model, i, [], input.leadDays, outDays)
      const firsts = outDays.filter((day, k) => outDays[k - 1] !== day - 1)
      return firsts.map((from) => {
        let to = from
        while (outDays.includes(to + 1)) to++
        return { sku, from: date(from), to: date(to), days: to - from + 1 }
      })
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.sku.localeCompare(b.sku))
}

export type OrderReason = {
  /** The start of the gap this order is there to fill: the one at or after its arrival, were it not placed. */
  runsOutOn: string | null
  /**
   * The near-term loss if the order waits for the next order date: the extra profit lost before the
   * delayed goods land. Later orders, and selling that stock later, may make up part of it.
   */
  lossIfLater: number
  /** Why it was not placed on the order date before. */
  waitingFor: "money" | "factory" | null
}

/** One reason per order of the plan, each found by moving that order alone. */
export function explainOrders(input: PlanInput, result: PlanResult): OrderReason[] {
  const model = buildModel(input)
  const lead = input.leadDays
  const days = orderDays(model)
  const orders = result.orders.map((order) => toSimOrder(model, order))
  const bare = cashFlow(model, input.fixed ? [toSimOrder(model, input.fixed)] : [], lead)

  return orders.map((order) => {
    const others = orders.filter((other) => other !== order)
    const movedTo = (day: number) => [...others, { ...order, day }]

    const outDays: number[] = []
    shelf(model, order.product, others, lead, outDays)
    // An older gap is not this order's to fill: look from the day its goods would land.
    const arrival = arrivalDay(model, order.day, lead)
    let gap = outDays.find((day) => day >= arrival)
    while (gap !== undefined && outDays.includes(gap - 1)) gap--

    // With no later date, the choice is between this order and none.
    const next = days.find((day) => day > order.day)
    const waiting = next === undefined ? others : movedTo(next)
    const until = next === undefined ? LOSS_DAYS : Math.min(LOSS_DAYS, arrivalDay(model, next, lead))
    const lost = (plan: Order[]) => shelf(model, order.product, plan, lead, undefined, until).lost
    const lossIfLater = lost(waiting) - lost(orders)

    let waitingFor: OrderReason["waitingFor"] = null
    const previous = days.findLast((day) => day < order.day)
    if (previous !== undefined) {
      const cash = cashFlow(model, movedTo(previous), lead)
      if (cash.some((_, day) => breaksBalance(model, cash, bare, day))) waitingFor = "money"
      else if (model.noOrders.some((c) => c.start < order.day && c.end > previous)) waitingFor = "factory"
    }

    return {
      runsOutOn: gap === undefined ? null : addDays(input.today, gap),
      lossIfLater: Math.max(0, Math.round(lossIfLater)),
      waitingFor,
    }
  })
}

export type PlanMonth = {
  month: string; opening: number; budgetIn: number; toPay: number; closing: number
  orders: PlanResult["orders"]
}

/** The plan's money month by month, from today to the last day an order may be placed. */
export function planMonths(input: PlanInput, result: PlanResult): PlanMonth[] {
  const months: PlanMonth[] = []
  for (let day = 0; day <= LAST_ORDER_DAY; day++) {
    const date = addDays(input.today, day)
    const month = date.slice(0, 7)
    let current = months.at(-1)
    if (current?.month !== month) {
      const opening = current ? current.closing : input.balance
      current = { month, opening, budgetIn: 0, toPay: 0, closing: opening, orders: [] }
      months.push(current)
    }
    const budgetIn = input.transfers.reduce((sum, t) => (t.date === date ? sum + t.amount : sum), 0)
    const closing = result.balances[day].balance
    current.budgetIn += budgetIn
    // Whatever the day's transfers do not explain was paid out: bills and the orders' costs.
    current.toPay += current.closing + budgetIn - closing
    current.closing = closing
    current.orders.push(...result.orders.filter((order) => order.date === date))
  }
  return months
}

/** How far the bills alone take the account under its minimum, and when. */
export function shortfall(input: PlanInput): { amount: number; date: string } | null {
  const cash = cashFlow(buildModel(input), [], input.leadDays)
  const lowest = cash.reduce((low, balance, day) => (balance < cash[low] ? day : low), 0)
  const amount = input.minBalance - cash[lowest]
  return amount > 0.001 ? { amount, date: addDays(input.today, lowest) } : null
}

/** The money that no bill needs, now or later, and the first day there is any. Null when no order could use it. */
export function freeMoney(input: PlanInput): { date: string; amount: number } | null {
  const free = cashFlow(buildModel(input), [], input.leadDays).map((balance) => balance - input.minBalance)
  for (let day = free.length - 2; day >= 0; day--) free[day] = Math.min(free[day], free[day + 1])
  const first = free.findIndex((amount) => amount > 0.001)
  return first < 0 || first > LAST_ORDER_DAY ? null : { date: addDays(input.today, first), amount: free[first] }
}

/** The orderable quantities either side of a typed one; none needed if it can be ordered as it is. */
export function nearestQuantities(product: PlanProduct, typed: number): number[] {
  const smallest = wholeCartons(product, Math.max(1, product.minQuantity))
  if (!Number.isInteger(typed) || typed < smallest) return [smallest]
  const above = wholeCartons(product, typed)
  return above === typed ? [] : [above - Math.max(1, product.cartonSize), above]
}
