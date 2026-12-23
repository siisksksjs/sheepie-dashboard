"use client"

import { ChevronDown } from "lucide-react"
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import type { WhyNoOrders } from "@/lib/restock/other-products"
import { LAST_ORDER_DAY } from "@/lib/restock/plan"
import { dayText } from "@/lib/restock/plan-text"
import { arrivalText, isUrgent, outTexts, rowNote, statusText, timelineAt, timelineMonths, type TimelineRow } from "@/lib/restock/plan-timeline"
import { cn } from "@/lib/utils"
import { Facts } from "./open-row"

/** The months stand above the bars, so both use these columns. */
const COLUMNS = "sm:grid sm:grid-cols-[220px_minmax(0,1fr)] sm:gap-x-5"
const IN_STOCK = "bg-secondary"
/** Striped, so that it does not depend on its colour. */
const OUT = "bg-[repeating-linear-gradient(135deg,#9b2f1f_0_2px,#fbe9e5_2px_6px)] ring-1 ring-inset ring-[#9b2f1f]/60"
/** Without sales there is no telling how long a product is out, so it is no gap: just an empty line. */
const EMPTY = "bg-white ring-1 ring-inset ring-primary/25"
const ARRIVAL = "w-[3px] rounded-full bg-primary"
const ORDER = "size-3.5 rounded-full border-[3px] border-primary bg-white"

/** A mark in the middle of its day, but never over the edge of the line. */
const markAt = (at: number, half: number) => ({ left: `clamp(0px, calc(${at}% - ${half}px), calc(100% - ${2 * half}px))` })

/** How near the pointer has to be to a mark, in pixels: all of an order's circle, also at the ends of the line. */
const MARK_REACH = 14
/** The narrowest a gap is drawn, in pixels: one that starts on the last day is still seen, so it can be pointed at too. */
const LEAST_GAP = 3
/** The note goes under the bar when there is less room than this above it, in pixels. */
const NOTE_ROOM = 120

/** Slides along with the pointer, so that it starts and ends with the line. */
const slideAt = (at: number) => ({ left: `${at}%`, transform: `translateX(-${at}%)` })

type Pointed = { day: number; reach: number; isLow: boolean }

/** The dates of what is under the pointer. A tap shows them too. Whoever cannot point has them in the opened row. */
function PointedBar({ row, today }: { row: TimelineRow; today: string }) {
  const [pointed, setPointed] = useState<Pointed | null>(null)
  const zone = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const isShown = pointed !== null

  useEffect(() => {
    if (!isShown) return
    const hide = (event: Event) => {
      const isElsewhere = event.type === "pointerdown" && !zone.current?.contains(event.target as Node)
      if (isElsewhere || (event as KeyboardEvent).key === "Escape") setPointed(null)
    }
    document.addEventListener("pointerdown", hide)
    document.addEventListener("keydown", hide)
    return () => {
      document.removeEventListener("pointerdown", hide)
      document.removeEventListener("keydown", hide)
    }
  }, [isShown])

  function point(clientX: number) {
    const { left, width, top } = line.current!.getBoundingClientRect()
    const isAtEnd = clientX >= left + width - LEAST_GAP
    const day = isAtEnd ? LAST_ORDER_DAY : (Math.max(0, clientX - left) / width) * LAST_ORDER_DAY
    setPointed({ day, reach: (MARK_REACH / width) * LAST_ORDER_DAY, isLow: top < NOTE_ROOM })
  }
  // A finger that moves is scrolling. Its tap comes as a click.
  const isFinger = (event: PointerEvent) => event.pointerType === "touch"

  const shown = pointed && timelineAt(row, pointed.day, today, pointed.reach)
  const at = shown ? (shown.day / LAST_ORDER_DAY) * 100 : 0
  return (
    <div
      ref={zone}
      aria-hidden
      className={cn("relative z-10 -mx-2.5 px-2.5", isShown && "z-20")}
      onPointerMove={(event) => !isFinger(event) && point(event.clientX)}
      onPointerLeave={(event) => !isFinger(event) && setPointed(null)}
      onClick={(event) => point(event.clientX)}
    >
      <div ref={line} className="relative">
        <Bar row={row} />
        {pointed && shown && (
          <div className="num pointer-events-none">
            <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground" style={{ left: `${at}%` }} />
            <span className="absolute top-full whitespace-nowrap rounded bg-foreground px-1.5 text-[12px] font-semibold leading-5 text-white" style={slideAt(at)}>
              {dayText(shown.date, today)}
            </span>
            <span
              className={cn(
                "absolute w-max max-w-full rounded-[10px] border border-primary/15 bg-white px-2.5 py-1.5 text-[13px] font-semibold leading-snug shadow-md",
                pointed.isLow ? "top-[calc(100%+24px)]" : "bottom-[calc(100%+2px)]",
              )}
              style={slideAt(at)}
            >
              {shown.lines.map((text) => <span key={text} className="block">{text}</span>)}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

function Bar({ row: { gaps, arrivals, orders, empty } }: { row: TimelineRow }) {
  return (
    <span className="relative block h-7">
      <span className={cn("absolute inset-x-0 top-2 block h-3 overflow-hidden rounded-full", IN_STOCK)}>
        {empty > 0 && <span className={cn("absolute inset-y-0 left-0", EMPTY)} style={{ width: `${empty}%` }} />}
        {gaps.map(({ from, start, width }) => (
          <span key={from} className={cn("absolute inset-y-0", OUT)} style={{ left: `min(${start}%, calc(100% - ${LEAST_GAP}px))`, width: `${width}%`, minWidth: LEAST_GAP }} />
        ))}
      </span>
      {/* One that lands after the last day has no place here. It is in the note. */}
      {arrivals.filter(({ at }) => at <= 100).map(({ date, late, delivered, at }) => (
        <span key={`${date} ${late} ${delivered}`} className={cn("absolute top-0.5 h-6", ARRIVAL)} style={markAt(at, 1.5)} />
      ))}
      {orders.map(({ index, at }) => <span key={index} className={cn("absolute top-[7px]", ORDER)} style={markAt(at, 7)} />)}
    </span>
  )
}

const Key = ({ mark, children }: { mark: string; children: ReactNode }) => (
  <li className="flex items-center gap-1.5"><span aria-hidden className={cn("block flex-none", mark)} />{children}</li>
)

type RowProps = {
  row: TimelineRow
  today: string
  earliest: string | null
  /** By place in the plan: when each order lands, and why it is placed. */
  orderDetails: { arrivesOn: string; reason: string }[]
  onSettings: OpenSettings
}

export type OpenSettings = (part: NonNullable<WhyNoOrders["action"]>["opens"], sku: string) => void

function Row({ row, today, earliest, orderDetails, onSettings }: RowProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { text: whyNot, action } = row.whyNot ?? {}
  return (
    <li className="py-1">
      {/* The button reaches over the whole row, but not over the bar, which shows its dates, nor the way to Settings. */}
      <div className={cn("relative -mx-2 rounded-[14px] px-2 py-2.5 transition-colors has-[button[aria-expanded]:hover]:bg-white/60 has-[button[aria-expanded]:focus-visible]:ring-2 has-[button[aria-expanded]:focus-visible]:ring-primary", COLUMNS)}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex w-full min-w-0 items-start justify-between gap-2 text-left after:absolute after:inset-0 focus-visible:outline-none"
        >
          <span className="min-w-0 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-2">
            <span className="block break-words text-[14.5px] font-bold leading-snug">{row.name}</span>
            <span className={cn("num block text-[13px] font-semibold", isUrgent(row) ? "text-[#9b2f1f]" : "text-muted-foreground")}>{statusText(row, today)}</span>
          </span>
          <ChevronDown aria-hidden className={cn("mt-0.5 size-4 flex-none text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <div className="min-w-0">
          <PointedBar row={row} today={today} />
          <p className="sr-only">{outTexts(row, today, null).join(" ")}</p>
          <p className="num break-words text-[13px] text-muted-foreground">{rowNote(row, today)}</p>
          {whyNot && (
            <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
              {whyNot}
              {action && (
                <Button type="button" variant="link" size="sm" className="relative z-10 h-auto p-0 py-0.5 text-[13px] underline" onClick={() => onSettings(action.opens, row.sku)}>
                  {action.label}<span className="sr-only"> for {row.name}</span>
                </Button>
              )}
            </p>
          )}
        </div>
      </div>
      <div id={id} hidden={!open} className="pb-3 pt-1 sm:pl-[240px]">
        <dl className="num grid gap-2 text-[13px]">
          <Facts label="Stock" lines={outTexts(row, today, earliest)} />
          <Facts label="On the way" lines={row.arrivals.map((arrival) => arrivalText(arrival, today))} />
          <Facts
            label="To order"
            lines={row.orders.map(({ date, quantity, index }) => {
              const { arrivesOn, reason } = orderDetails[index!]
              return (
                <>
                  <strong>{quantity.toLocaleString("id-ID")} {date === today ? "today" : `on ${dayText(date, today)}`}</strong>, lands around {dayText(arrivesOn, today)}. {reason}
                </>
              )
            })}
          />
        </dl>
      </div>
    </li>
  )
}

/** When each product is in stock, from today on. */
export function PlanTimeline({ rows, today, ...details }: { rows: TimelineRow[] } & Omit<RowProps, "row">) {
  if (rows.length === 0) return null
  const months = timelineMonths(today)
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1.5">
        <h3 className="font-body text-[16px] font-bold">Next {LAST_ORDER_DAY} days</h3>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
          <Key mark={cn("h-2.5 w-5 rounded-full", IN_STOCK)}>In stock</Key>
          <Key mark={cn("h-2.5 w-5 rounded-full", OUT)}>Out of stock</Key>
          <Key mark={cn("h-4", ARRIVAL)}>Goods arrive</Key>
          <Key mark={ORDER}>Order day</Key>
        </ul>
      </div>
      <div aria-hidden className={cn("mt-3", COLUMNS)}>
        <div className="relative h-4 text-[12px] font-semibold text-muted-foreground sm:col-start-2">
          {months.map(({ label, at }) => (
            <span key={label} className="absolute border-l border-primary/25 pl-1 leading-4" style={{ left: `${at}%` }}>{label}</span>
          ))}
        </div>
      </div>
      <ul className="divide-y divide-primary/[0.08]">
        {rows.map((row) => <Row key={row.sku} row={row} today={today} {...details} />)}
      </ul>
    </section>
  )
}
