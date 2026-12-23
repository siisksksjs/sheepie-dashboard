"use client"

import { AlertTriangle, CircleCheck, Clock, ShoppingCart } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Stat } from "@/components/ui/page"
import { missingFromPlan } from "@/lib/restock/other-products"
import type { PlannedOrder } from "@/lib/restock/plan"
import { missingCosts } from "@/lib/restock/plan-bills"
import { missedTransfer } from "@/lib/restock/plan-money"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import {
  balanceText, billsText, dayText, everyText, millions, missedTransferText, missingText, nextSplitText, pocketNotice, uncountedBillsText,
} from "@/lib/restock/plan-text"
import { nextOrderDay, planAnswer, type OrderDay, type PlanAnswer } from "@/lib/restock/plan-timeline"
import { billsNow, needsNextYearHolidays, staleCosts, uncountedBills } from "@/lib/restock/plan-view"
import type { AverageLegs, DeliveredGoods } from "@/lib/restock/shipping-legs"
import { cn } from "@/lib/utils"
import { RefreshFinance } from "./plan-finance"
import { PlanOrders } from "./plan-orders"
import { BalanceForm, PlanSettings, type SettingsPart } from "./plan-settings"

const WHY_SKIPPED: Record<RestockPlanData["skipped"][number]["why"], string> = {
  "no cost": "a cost is not known",
  "no sales": "it has no recent sales to plan from",
  "sells below cost": "it sells for less than it costs",
}

const TONES: Record<PlanAnswer["tone"], { icon: typeof Clock; look: string }> = {
  act: { icon: ShoppingCart, look: "border-primary/40 bg-secondary/45" },
  wait: { icon: Clock, look: "border-primary/[0.1] bg-secondary/20" },
  ok: { icon: CircleCheck, look: "border-primary/[0.1] bg-secondary/20" },
}

/** The answer, and what to order on that day when the box is pointed at. A tap or the keyboard opens it too. */
function Answer({ answer: { title, why, tone }, day, settings }: { answer: PlanAnswer; day: OrderDay | null; settings: ReactNode }) {
  const { icon: Icon, look } = TONES[tone]
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const pressedWith = useRef("")
  const id = useId()
  const isShown = open && day !== null

  useEffect(() => {
    if (!isShown) return
    const hide = (event: Event) => {
      const isElsewhere = event.type === "pointerdown" && !box.current?.contains(event.target as Node)
      if (isElsewhere || (event as KeyboardEvent).key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", hide)
    document.addEventListener("keydown", hide)
    return () => {
      document.removeEventListener("pointerdown", hide)
      document.removeEventListener("keydown", hide)
    }
  }, [isShown])

  // A finger opens it with its tap, which comes as a click. The settings' dialog sends its events here too.
  const point = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" && event.currentTarget.contains(event.target as Node)) setOpen(true)
  }
  return (
    <div
      ref={box}
      onPointerOver={point}
      onPointerLeave={(event) => event.pointerType !== "touch" && setOpen(false)}
      // A press on plain text in here gives the focus to the tab's panel around it, which is not leaving.
      onBlur={({ currentTarget, relatedTarget: next }) => next && !currentTarget.contains(next) && !next.contains(currentTarget) && setOpen(false)}
      className={cn("relative grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1.5 rounded-[18px] border p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:p-5", isShown && "z-30", look)}
    >
      <Icon aria-hidden className="mt-1.5 size-5 max-sm:hidden" />
      <h2 className="break-words font-display text-[20px] font-semibold leading-tight sm:text-[25px]">
        {day ? (
          <button
            type="button"
            aria-expanded={isShown}
            aria-controls={id}
            // Safari calls a finger's click a mouse's, so the press before it says which one it was.
            onPointerDown={(event) => { pressedWith.current = event.pointerType }}
            // The mouse has opened it already, so its click must not close it again. A click by keyboard has no detail.
            onClick={(event) => setOpen((event.detail !== 0 && pressedWith.current !== "touch") || !open)}
            className="rounded text-left underline decoration-primary/35 decoration-dotted decoration-2 underline-offset-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {title}
          </button>
        ) : title}
      </h2>
      {settings}
      {why && <p className="num col-span-full max-w-[68ch] text-[14.5px] sm:col-start-2">{why}</p>}
      {day && (
        // The room above it belongs to it, so that the pointer can cross over.
        <div id={id} hidden={!isShown} className="absolute inset-x-0 top-full pt-1.5 sm:left-12 sm:right-auto sm:w-[420px]">
          <div className="num grid gap-2 rounded-[14px] border border-primary/15 bg-white p-4 text-[14px] shadow-lg">
            <p className="font-bold">{day.title}</p>
            <ul className="grid gap-1.5">
              {day.orders.map(({ sku, name, quantity, supplierAmount }) => (
                <li key={sku} className="grid grid-cols-[minmax(0,1fr)_auto_84px] gap-x-3">
                  <span className="break-words">{name}</span>
                  <strong>{quantity.toLocaleString("id-ID")}</strong>
                  <span className="text-right text-muted-foreground">{millions(supplierAmount)}</span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-3 border-t border-primary/[0.1] pt-2 font-semibold">
              <span>Pay supplier</span><span>{millions(day.supplierAmount)}</span>
            </p>
            {day.then && <p className="break-words text-[13px] text-muted-foreground">{day.then}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

/** The balance in use, the bills due now, and the next money. */
function Figures({ plan, balance, today, onUpdate }: {
  plan: RestockPlanData; balance: NonNullable<RestockPlanData["balance"]>; today: string; onUpdate: () => void
}) {
  const { pocket, settings, nextTransfer, nextSplit, payments } = plan
  const { source, amount } = balance
  const bills = billsText(billsNow(payments, today, source), uncountedBills(plan), today)
  // The dates in Settings only go with a balance that was typed.
  const money = source === "manual"
    ? nextTransfer && { label: "Next transfer", ...nextTransfer, note: `Estimate, ${everyText(settings.transfer_every_days)}` }
    : nextSplit && pocket && { label: "Next money in", ...nextSplit, note: nextSplitText(nextSplit, pocket, today) }

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      <Stat
        label={source === "pocket" ? "Restock pocket" : "Stock account"}
        value={<span className={cn("max-sm:text-[19px]", amount < 0 && "text-[#9b2f1f]")}>{millions(amount)}</span>}
        note={
          <>
            {balanceText(balance, today)}
            {source === "manual" && (
              <Button type="button" variant="link" size="sm" className="ml-1.5 h-auto p-0 text-[12px] underline" onClick={onUpdate}>Update balance</Button>
            )}
          </>
        }
      />
      <Stat label="Bills due now" value={<span className="max-sm:text-[19px]">{bills.value}</span>} note={bills.note} />
      {money && (
        <Stat
          className="max-sm:col-span-2"
          label={`${money.label}, ${money.date === today ? "today" : dayText(money.date, today)}`}
          value={<><span className="font-body text-[14px]">about</span> {millions(money.amount)}</>}
          note={money.note}
        />
      )}
    </div>
  )
}

/** `action` is null when only finance can help. */
type Problem = { key: string; text: ReactNode; action: ReactNode }

/** What makes the plan wrong until it is put right. Never folded away. `aboveCash`: the next order costs more than there is. */
function Problems({ plan, aboveCash, today, onOpen }: {
  plan: RestockPlanData; aboveCash: string | null; today: string; onOpen: (part: SettingsPart) => void
}) {
  const { balance, nextTransfer, productRows, names, closures, freightRates: rates, settings } = plan
  const notice = pocketNotice(plan, today)
  const missed = missedTransfer({ balance, nextTransfer, everyDays: settings.transfer_every_days, today })
  const uncounted = uncountedBillsText(uncountedBills(plan))
  const stale = staleCosts(productRows, today).map((sku) => names[sku] ?? sku)

  const skipped = missingFromPlan(plan)
  const whyOf = ({ sku, name, why }: RestockPlanData["skipped"][number]) => {
    const row = why === "no cost" && productRows.find((other) => other.sku === sku)
    const lacks = row ? missingText(name, missingCosts(row, { rows: productRows, rates, names }, settings.default_forwarder)) : ""
    return lacks ? `${WHY_SKIPPED[why]} (${lacks})` : WHY_SKIPPED[why]
  }
  const opens = (part: SettingsPart, label: string) => <Button type="button" variant="outline" size="sm" onClick={() => onOpen(part)}>{label}</Button>

  const problems: (Problem | null | false)[] = [
    aboveCash !== null && { key: "cash", text: aboveCash, action: null },
    notice !== null && { key: "finance", text: notice, action: <RefreshFinance /> },
    missed !== null && { key: "transfer", text: missedTransferText(missed, today), action: opens("balance", "Update balance") },
    uncounted !== null && {
      key: "bills", text: uncounted, action: <Button asChild variant="outline" size="sm"><a href="#restock-payments">Open bills</a></Button>,
    },
    skipped.length > 0 && {
      key: "products",
      text: skipped.map((product) => <span key={product.sku} className="block">{product.name} is not in the plan: {whyOf(product)}.</span>),
      action: opens("products", "Open products"),
    },
    stale.length > 0 && { key: "costs", text: `Costs last checked over 90 days ago: ${stale.join(", ")}.`, action: opens("products", "Check costs") },
    needsNextYearHolidays(closures, today) && {
      key: "holidays", text: "No factory closure is entered for next year, so the plan would order right through it.", action: opens("closures", "Add holidays"),
    },
  ]
  const shown = problems.filter((problem): problem is Problem => Boolean(problem))
  if (shown.length === 0) return null
  return (
    <ul className="grid gap-2" aria-label="What makes this plan wrong">
      {shown.map(({ key, text, action }) => (
        <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border border-[#d48b2c]/30 bg-[#d48b2c]/10 px-3.5 py-2 text-[13.5px] text-[#8a5212]">
          <AlertTriangle aria-hidden className="size-4 flex-none" />
          <div className="min-w-0 flex-1 basis-[200px] break-words">{text}</div>
          {action}
        </li>
      ))}
    </ul>
  )
}

/** The Plan tab. `averages`: how long the seller and the shipping took so far, for Settings. Null when that cannot be measured yet. `delivered`: by the forwarder's tracking, and not received yet. */
export function PlanCard({ plan, averages, delivered, today, onLogOrder }: {
  plan: RestockPlanData; averages: AverageLegs[] | null; delivered: DeliveredGoods[]; today: string; onLogOrder: (order: PlannedOrder) => void
}) {
  const [settings, setSettings] = useState<{ part: SettingsPart; sku?: string } | null>(null)
  const openPart = (part: SettingsPart | null) => setSettings(part && { part })
  const { input, suggested, balance } = plan
  const answer = useMemo(() => planAnswer(plan), [plan])
  const day = useMemo(() => nextOrderDay(suggested, plan.names, today), [suggested, plan.names, today])
  const problems = (aboveCash: string | null) => <Problems plan={plan} aboveCash={aboveCash} today={today} onOpen={openPart} />
  return (
    <section className="glass grid min-w-0 gap-5 rounded-[22px] p-3 sm:p-5">
      <Answer answer={answer} day={day} settings={<PlanSettings plan={plan} averages={averages} today={today} part={settings?.part ?? null} onPart={openPart} sku={settings?.sku} />} />
      {input && suggested && balance ? (
        <>
          <Figures plan={plan} balance={balance} today={today} onUpdate={() => openPart("balance")} />
          <PlanOrders plan={plan} input={input} suggested={suggested} delivered={delivered} onLogOrder={onLogOrder} onSettings={(part, sku) => setSettings({ part, sku })} problems={problems} />
        </>
      ) : (
        <>
          {problems(null)}
          <div className="max-w-xl"><BalanceForm plan={plan} today={today} /></div>
        </>
      )}
    </section>
  )
}
