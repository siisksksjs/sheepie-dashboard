"use client"

import { Fragment, useId, useMemo, useState, useTransition, type ReactNode } from "react"

import { Warning } from "@/components/grow/data-note"
import { Tag } from "@/components/grow/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { compareForwarders } from "@/lib/restock/freight"
import {
  earliestArrival, planRestock,
  type PlanInput, type PlannedOrder, type PlanProduct, type PlanResult,
} from "@/lib/restock/plan"
import { goodsProducts, toFreightRate } from "@/lib/restock/plan-bills"
import { isAboveCash, type BalanceSource } from "@/lib/restock/plan-money"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import {
  aboveCashText, accountName, closureText, comparisonText, dayRange, dayText, itemsText, LOG_ORDER_NOTE, millions, monthText, shortAmount,
} from "@/lib/restock/plan-text"
import { orderReasons, timeline } from "@/lib/restock/plan-timeline"
import { orderShortfall, settleQuantity, shownMonths, typedQuantity, type PlanEvent, type ShownMonth } from "@/lib/restock/plan-view"
import type { DeliveredGoods } from "@/lib/restock/shipping-legs"
import { PlanTimeline, type OpenSettings } from "./plan-timeline"

type Names = Record<string, string>

const Folded = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details open={open} className="border-t border-primary/[0.1] pt-4">
    <summary className="w-fit cursor-pointer rounded text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</summary>
    <div className="mt-3">{children}</div>
  </details>
)

const EventLine = ({ when, children }: { when: string; children: ReactNode }) => (
  <li className="grid grid-cols-[76px_minmax(0,1fr)] gap-3 text-[13px] sm:grid-cols-[120px_minmax(0,1fr)]">
    <span className="num font-semibold text-muted-foreground">{when}</span>
    <div className="min-w-0 break-words">{children}</div>
  </li>
)

type EventProps = { event: PlanEvent; input: PlanInput; result: PlanResult; reasons: string[]; nextIndex: number; names: Names }

function PlanEventLine({ event, input, result, reasons, nextIndex, names }: EventProps) {
  const { today, stopDaysBefore } = input
  switch (event.type) {
    case "closure":
      return (
        <EventLine when={dayRange(event.closure.start, event.closure.end, today)}>
          {closureText(event.closure, stopDaysBefore)} {!event.closure.confirmed && <Tag variant="warning">Estimate</Tag>}
        </EventLine>
      )
    case "delivery":
      return (
        <EventLine when={dayText(event.date)}>
          Lands: {itemsText(event.items, names)}
          {event.freightAmount !== null && ` · freight ${millions(event.freightAmount)}`}
          {event.isGuess && " · late, so this day is only a guess"}
        </EventLine>
      )
    case "cost":
      return (
        <EventLine when={dayText(event.date)}>
          {event.part === "freight" ? "Freight" : "Local packaging"} for {itemsText(event.items, names)}: {millions(event.amount)}
        </EventLine>
      )
    case "due":
      return <EventLine when="Today">{millions(event.amount)} due now, or paid but not taken off the balance, listed under Bills</EventLine>
    case "bills":
      return <EventLine when={dayText(event.date)}>Bills due: {millions(event.amount)}</EventLine>
    case "order": {
      const order = result.orders[event.index]
      return (
        <EventLine when={dayText(event.date)}>
          <strong>Order: {itemsText([order], names)}</strong> · supplier {millions(order.supplierAmount)}
          {event.lastBefore && ` · last order day before ${event.lastBefore}`}
          <span className="block text-muted-foreground">{event.index === nextIndex ? "Shown under Next order details." : reasons[event.index]}</span>
        </EventLine>
      )
    }
  }
}

type MonthsProps = { months: ShownMonth[]; source: BalanceSource; /** Where "Budget in" comes from. */ budget: string } & Omit<EventProps, "event">

function Months({ months, source, budget, ...rest }: MonthsProps) {
  return (
    <table className="num w-full table-fixed text-[13px] sm:text-[14px]">
      <caption className="mb-2 text-left text-[13px] text-muted-foreground">
        Money in the {accountName(source)}, in rupiah. Budget in is an estimate: {budget}. Orders after {monthText(months[months.length - 1].month)} are not listed.
      </caption>
      <thead className="text-right text-[12.5px] text-muted-foreground">
        <tr>
          <th scope="col" className="w-[15%] pb-1.5 text-left font-semibold">Month</th>
          {["Opening", "Budget in", "To pay", "Closing"].map((label) => (
            <th key={label} scope="col" className="pb-1.5 pl-1 align-bottom font-semibold">{label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {months.map(({ month, opening, budgetIn, toPay, closing, events }) => (
          <Fragment key={month}>
            <tr className="border-t border-primary/[0.1] text-right">
              <th scope="row" className="py-2.5 text-left font-bold">{monthText(month)}</th>
              <td className="py-2.5 pl-1">{shortAmount(opening)}</td>
              <td className="py-2.5 pl-1">{shortAmount(budgetIn)}</td>
              <td className="py-2.5 pl-1">{shortAmount(toPay)}</td>
              <td className="py-2.5 pl-1 font-bold">{shortAmount(closing)}</td>
            </tr>
            {events.length > 0 && (
              <tr>
                <td colSpan={5} className="pb-4">
                  <ul className="grid gap-2">
                    {events.map((event, i) => <PlanEventLine key={i} event={event} {...rest} />)}
                  </ul>
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

type NextOrderProps = {
  order: PlanResult["orders"][number]
  reason: string
  product: PlanProduct
  today: string
  suggested: number
  text: string
  onText: (text: string) => void
  working: boolean
  /** The freight at each forwarder. */
  comparison: ReturnType<typeof comparisonText>
  notes: ReactNode
  onLogOrder: (order: PlannedOrder) => void
}

function NextOrder({ order, reason, product, today, suggested, text, onText, working, comparison, notes, onLogOrder }: NextOrderProps) {
  const id = useId()
  const { quantity, choices } = typedQuantity(product, text)
  const invalid = quantity === null
  const edited = text !== String(suggested)
  const cartons = order.quantity / product.cartonSize
  const status = invalid
    ? `Order full cartons of ${product.cartonSize}, at least ${product.minQuantity}. The plan still uses ${order.quantity}.`
    : working
      ? "Working out the rest of the plan…"
      : edited && `The plan now uses ${order.quantity}. This is not saved.`
  return (
    <section className="glass-inset grid gap-3 rounded-[18px] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-body text-[13px] font-bold text-muted-foreground">Next order</h3>
        {order.date === today ? <Tag variant="destructive">Order now</Tag> : <Tag variant="secondary">Order on {dayText(order.date)}</Tag>}
      </div>
      <p className="break-words font-display text-[20px] font-semibold leading-tight">{product.name}</p>
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[14px]">
          <label htmlFor={id} className="font-semibold">Quantity</label>
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            min={product.minQuantity}
            step={product.cartonSize}
            value={text}
            onChange={(event) => onText(event.target.value)}
            aria-invalid={invalid}
            aria-describedby={`${id}-help`}
            className="num w-28"
          />
          {!invalid && product.cartonSize > 1 && <span className="num">{cartons} {cartons === 1 ? "carton" : "cartons"}</span>}
          {edited && (
            <Button type="button" variant="outline" size="sm" onClick={() => onText(String(suggested))}>
              Back to the suggested {suggested}
            </Button>
          )}
        </div>
        <div id={`${id}-help`} role="status" className="text-[13px] text-muted-foreground">
          {status && <p className="mt-2">{status}</p>}
        </div>
      </div>
      {invalid && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          Nearest:
          {choices.map((choice) => (
            <Button key={choice} type="button" variant="outline" size="sm" onClick={() => onText(String(choice))}>
              Use {choice}
            </Button>
          ))}
        </div>
      )}
      <p className="num text-[14px] font-semibold">
        Pay supplier {millions(order.supplierAmount)} · local packaging {millions(order.packagingAmount)} around {dayText(order.packagingOn)}
        {" "}· freight {millions(order.freightAmount)} around {dayText(order.freightOn)} · lands around {dayText(order.arrivesOn)}
      </p>
      {comparison && (
        <div className="text-[13px]">
          {comparison.line && <p className="num">{comparison.line}</p>}
          {comparison.leftOut && <p className="text-muted-foreground">{comparison.leftOut}</p>}
        </div>
      )}
      <p className="text-[14px]">Why: {reason}</p>
      {notes}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          disabled={invalid || working}
          aria-describedby={`${id}-log`}
          onClick={() => onLogOrder({ date: order.date, sku: order.sku, quantity: order.quantity })}
        >
          Log this order
        </Button>
        <p id={`${id}-log`} className="text-[13px] text-muted-foreground">{LOG_ORDER_NOTE}</p>
      </div>
    </section>
  )
}

/**
 * When each product runs out, the next order, whose quantity can be tried out, and the months. All follow that quantity.
 * `problems` stand on top. They are given what is wrong with the next order itself, or null.
 */
export function PlanOrders({ plan: data, input, suggested, delivered, onLogOrder, onSettings, problems }: {
  plan: RestockPlanData; input: PlanInput; suggested: PlanResult; delivered: DeliveredGoods[]; onLogOrder: (order: PlannedOrder) => void
  onSettings: OpenSettings
  problems: (aboveCash: string | null) => ReactNode
}) {
  const { today } = input
  const source = data.balance?.source ?? null
  const { names, productRows, freightRates, pocket, nextSplit, sharePercent, monthlyBudget, settings: { default_forwarder: usual } } = data
  const { others } = data
  const next = suggested.orders.at(0)
  const product = next && input.products.find(({ sku }) => sku === next.sku)
  const key = next ? `${next.date} ${next.sku}` : ""
  const [typed, setTyped] = useState<{ key: string; text: string } | null>(null)
  const [tried, setTried] = useState<{ key: string; quantity: number } | null>(null)
  const [working, startWorking] = useTransition()

  const settled = product && next ? settleQuantity({ typed, tried }, key, product, next.quantity) : null
  // Forgotten, not only hidden: otherwise it would come back when the suggestion changes.
  if (settled && settled.typed !== typed) setTyped(settled.typed)
  if (settled && settled.tried !== tried) setTried(settled.tried)
  const quantity = settled?.quantity

  const plan = useMemo(() => {
    const isSuggested = !next || quantity === undefined || quantity === next.quantity
    const used = isSuggested ? input : { ...input, fixed: { date: next.date, sku: next.sku, quantity } }
    const result = isSuggested ? suggested : planRestock(used)
    return {
      result, reasons: orderReasons(used, result), months: shownMonths(used, result),
      rows: timeline(used, result, others, delivered), earliest: earliestArrival(used),
    }
  }, [input, suggested, others, delivered, next, quantity])
  const { result, reasons, months, rows, earliest } = plan

  function type(text: string) {
    setTyped({ key, text })
    const valid = product && typedQuantity(product, text).quantity
    if (valid) startWorking(() => setTried({ key, quantity: valid }))
  }

  const index = next ? result.orders.findIndex(({ date, sku }) => date === next.date && sku === next.sku) : -1
  const order = index < 0 ? undefined : result.orders[index]

  const comparison = order
    ? comparisonText(compareForwarders([order], goodsProducts([order], { rows: productRows, names }), freightRates.map(toFreightRate), usual), usual)
    : null

  const isTried = order !== undefined && order.quantity !== next?.quantity
  const short = isTried ? orderShortfall(result, order, input.minBalance) : null
  // What is ordered on the same day is paid from the same money.
  const sameDay = order ? result.orders.filter(({ date }) => date === order.date) : []
  const supplierAmount = sameDay.reduce((sum, other) => sum + other.supplierAmount, 0)
  const isAbove = order && pocket && nextSplit && isAboveCash({ date: order.date, supplierAmount }, pocket, nextSplit.date)
  const before = order ? result.orders.filter(({ date }) => date < order.date) : []

  return (
    <>
      {problems(isAbove ? aboveCashText(supplierAmount, sameDay.length, pocket) : null)}
      {/* Else the bars would follow a quantity that nothing on the page shows. */}
      {isTried && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px]">
          <span><strong>You are trying {itemsText([order], names)}.</strong> This is not saved.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => type(String(next?.quantity))}>Back to the suggested {next?.quantity}</Button>
        </p>
      )}
      <PlanTimeline
        rows={rows}
        today={today}
        earliest={earliest}
        onSettings={onSettings}
        orderDetails={result.orders.map(({ arrivesOn }, i) => ({ arrivesOn, reason: reasons[i] }))}
      />
      {order && product && next && settled && (
        <Folded title="Next order details" open={next.date === today}>
          <NextOrder
            order={order}
            reason={reasons[index]}
            product={product}
            today={today}
            suggested={next.quantity}
            text={settled.text}
            onText={type}
            working={working}
            onLogOrder={onLogOrder}
            comparison={comparison}
            // Both only come with a quantity that is tried out. What is wrong without one is among the problems.
            notes={
              <>
                {short && (
                  <Warning>
                    With {order.quantity}, the {accountName(source)} would be short by {millions(short.amount)} on {dayText(short.date)}. Order fewer, or top up.
                  </Warning>
                )}
                {before.length > 0 && (
                  <Warning>
                    With {order.quantity}, the plan places another order first:{" "}
                    {before.map((other) => `${itemsText([other], names)} on ${dayText(other.date)}`).join(", ")}.
                  </Warning>
                )}
              </>
            }
          />
        </Folded>
      )}
      <Folded title="Month by month">
        <Months
          months={months}
          source={source}
          budget={`about ${millions(monthlyBudget)} a month, ${sharePercent}% of the last 30 days' payout`}
          input={input}
          result={result}
          reasons={reasons}
          nextIndex={index}
          names={names}
        />
      </Folded>
    </>
  )
}
