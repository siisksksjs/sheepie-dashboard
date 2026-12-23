"use client"

import { Fragment, useId, useState, type FormEvent, type ReactNode } from "react"
import { toast } from "sonner"

import { GrowSection } from "@/components/grow/data-note"
import { Button } from "@/components/ui/button"
import { deletePayment, savePayment, setPaymentInBalance } from "@/lib/actions/restock-plan"
import { billList, billStatus, billTitle, billTotalsText, goodsText, joinWork, rowStatus, uncountedText, unpaidFreight } from "@/lib/restock/bill-rows"
import { billDates, billFreight, calculatedBill, restAfter, type UnbilledShipment } from "@/lib/restock/plan-bills"
import { oldestPaidDate, PAID_YEAR_ERROR, REST_UNANSWERED } from "@/lib/restock/plan-forms"
import { isTakenOff, reservedAmount, type BalanceSource, type Payment } from "@/lib/restock/plan-money"
import type { RestockPlanData, Shipment } from "@/lib/restock/plan-query"
import {
  BILL_KIND, CALCULATED, costHelp, dayText, forwarderChangeText, forwarderTotalText, freightText, inBalanceText, millions, notUpdatedText, pocketMark, restQuestion, rupiahText,
} from "@/lib/restock/plan-text"
import { billsNow } from "@/lib/restock/plan-view"
import { formatCurrency } from "@/lib/utils"
import { PocketTickField } from "./plan-finance"
import { ForwarderField, FreightBill, isSharedFreight } from "./plan-freight"
import { CheckField, DeleteButton, Field, FieldError, FormError, Opens, RupiahField, SaveButton, useSave } from "./plan-form-parts"
import { Facts, KeepFocus, OpenRow, RowHeading, StatusTag } from "./open-row"
import { useWork, useWorkScope, WorkContext } from "./row-work"

const UNTICKED = "Back with the bills the balance does not show"

const REST_ANSWERS = [
  { isDue: true, label: "Yes, add it as a bill of its own" },
  { isDue: false, label: "No, this was the whole bill" },
]

/** Neither answer is chosen for him: one of them takes money out of the plan. */
function RestQuestion({ rest, answer, onAnswer, error }: {
  rest: number; answer: boolean | null; onAnswer: (isDue: boolean) => void; error: string | undefined
}) {
  const id = useId()
  return (
    <fieldset role="radiogroup" className="grid gap-1.5" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1.5 text-sm font-semibold">{restQuestion(rest)}</legend>
      {REST_ANSWERS.map(({ isDue, label }) => (
        <label key={label} className="flex w-fit cursor-pointer items-center gap-2.5 py-1.5 text-sm font-medium">
          <input
            type="radio"
            name={id}
            checked={answer === isDue}
            onChange={() => onAnswer(isDue)}
            className="size-4 flex-none accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
          {label}
        </label>
      ))}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </fieldset>
  )
}

/** Without a payment, adds a bill. */
function PaymentForm({ plan, payment, today, onSaved }: { plan: RestockPlanData; payment?: Payment; today: string; onSaved: () => void }) {
  // What he has not touched follows the payment: an old estimate sent back would pass for the amount of a bill, and an
  // old empty paid date would take back a payment.
  const [typed, setTyped] = useState<{ amount?: string; dueOn?: string; paidOn?: string; note?: string }>({})
  const type = (values: typeof typed) => setTyped((current) => ({ ...current, ...values }))
  const {
    amount = payment ? String(payment.amount) : "", dueOn = payment?.dueOn ?? today, paidOn = payment?.paidOn ?? "", note = payment?.note ?? "",
  } = typed
  const { saving, error, save } = useSave()
  const freight = payment?.kind === "freight" && payment.paidOn === null ? payment : null
  const own = payment?.forwarder ?? plan.settings.default_forwarder
  const [chosen, setForwarder] = useState<string | null>(null)
  const forwarder = chosen ?? own
  const typedAmount = Number(rupiahText(amount))
  // As the save sees it: with another amount, or a new paid date, it is the real bill. Until then he can say that it is.
  const isUnchanged = payment !== undefined && payment.isEstimate && typedAmount === payment.amount && paidOn === (payment.paidOn ?? "")
  const canConfirm = isUnchanged && (freight !== null || payment.paidOn !== null)
  const [isTicked, setTicked] = useState(false)
  const isBilled = canConfirm && isTicked

  const rest = payment ? restAfter(payment, typedAmount, paidOn || null) : null
  // An answer is about one amount.
  const [answer, setAnswer] = useState<{ rest: number; isDue: boolean } | null>(null)
  const isRestDue = rest !== null && answer?.rest === rest ? answer.isDue : null
  const [asked, setAsked] = useState(false)

  const isTyped = amount !== (payment ? String(payment.amount) : "") || dueOn !== (payment?.dueOn ?? today) ||
    paidOn !== (payment?.paidOn ?? "") || note !== (payment?.note ?? "")
  useWork({ unsaved: isTyped || forwarder !== own || isTicked })

  function forwarderEffect(): string | null {
    if (!freight || forwarder === own) return null
    const { productRows: rows, freightRates: rates, names, shipments } = plan
    const goods = freight.batchId === null ? undefined : shipments[freight.batchId]
    return forwarderChangeText(
      forwarder,
      { amount: typedAmount > 0 ? typedAmount : freight.amount, isEstimate: isUnchanged && !isBilled, isDisputed: freight.isDisputed },
      billFreight(freight, goods, forwarder, { rows, rates, names }, isSharedFreight(plan, freight)),
    )
  }

  // A date already saved stays allowed, however old.
  const limit = oldestPaidDate(today)
  const earliestPaid = payment?.paidOn && payment.paidOn < limit ? payment.paidOn : limit

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (rest !== null && isRestDue === null) {
      setAsked(true)
      event.currentTarget.querySelector<HTMLElement>("input[type='radio']")?.focus()
      return
    }
    save(
      () =>
        savePayment({
          id: payment?.id, amount: rupiahText(amount), dueOn, paidOn: paidOn || null, note: note || null, forwarder: freight ? forwarder : null, isBilled,
          isRestDue: isRestDue ?? undefined,
        }),
      payment ? "Bill saved" : "Bill added",
      onSaved,
    )
  }

  return (
    <form onSubmit={submit} className="glass-inset grid gap-4 rounded-[16px] p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={payment ? "Note" : "What is it for?"}
          value={note}
          onChange={(event) => type({ note: event.target.value })}
          required={!payment}
        />
        <RupiahField
          label="Amount"
          value={amount}
          onValue={(text) => type({ amount: text })}
          help={
            payment?.kind === "packaging" || payment?.kind === "freight"
              ? costHelp(payment.kind, { ...payment, hasInvoice: payment.invoice !== null })
              : payment?.isEstimate && "This is an estimate. Type the real amount when you have the bill."
          }
          required
        />
        <Field label="Due on" type="date" value={dueOn} onChange={(event) => type({ dueOn: event.target.value })} required />
        <Field
          label="Paid on"
          type="date"
          min={earliestPaid}
          max={today}
          value={paidOn}
          onChange={(event) => type({ paidOn: event.target.value })}
          help={paidOn && paidOn < earliestPaid ? <span className="text-destructive">{PAID_YEAR_ERROR}</span> : "Leave empty until you pay it."}
        />
        {freight && <ForwarderField plan={plan} own={own} value={forwarder} onValue={setForwarder} effect={forwarderEffect()} />}
      </div>
      {canConfirm && (
        <CheckField label={freight ? "This is the amount on the forwarder's bill" : "This is the amount I paid"} checked={isTicked} onChecked={setTicked} />
      )}
      {rest !== null && (
        <RestQuestion
          rest={rest}
          answer={isRestDue}
          onAnswer={(isDue) => { setAnswer({ rest, isDue }); setAsked(false) }}
          error={asked && isRestDue === null ? REST_UNANSWERED : undefined}
        />
      )}
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <SaveButton saving={saving}>{payment ? "Save bill" : "Add bill"}</SaveButton>
        {payment && (
          <DeleteButton what="bill" saving={saving} onDelete={() => save(() => deletePayment(payment.id), "Bill deleted", onSaved)} />
        )}
      </div>
    </form>
  )
}

/** Once ticked, the bill goes to another list, so the message is the way back. */
async function untick(id: string) {
  const result = await setPaymentInBalance(id, false).catch(() => null)
  if (result?.success) toast.success(UNTICKED)
  else toast.error(result?.error ?? "No answer came back. Refresh the page to see if it was undone.")
}

/** While a bill is disputed, the higher of its two amounts. Once in the balance, what was paid. */
const countedAmount = (payment: Payment, source: BalanceSource) => (isTakenOff(payment, source) ? payment.amount : reservedAmount(payment))

/** `blocked`: something in the row is not saved yet. A ticked bill goes to the other list, and that would be lost. */
type TickProps = { payment: Payment; about: string; blocked: boolean }

/** With finance's balance: whether that shows a paid bill, and the owner's own word on it. */
function PocketMark({ expensesThrough, today, ...tick }: TickProps & { expensesThrough: string; today: string }) {
  const { payment } = tick
  const { text, hint } = pocketMark(payment, expensesThrough, today)
  return (
    <div className="grid gap-2 text-[13px]">
      <p>{text}.</p>
      {hint && <p className="max-w-[62ch] font-semibold text-[#8a5212]">{hint}</p>}
      <PocketTickField {...tick} />
    </div>
  )
}

/** For a typed balance. A tick means the plan no longer takes the bill off the balance. Unticking puts it back. */
function BalanceTick({ payment, about, blocked }: TickProps) {
  const { saving, error, save } = useSave()
  const help = useId()
  const isIn = payment.inBalanceAt !== null
  const tick = () => save(
    () => setPaymentInBalance(payment.id, !isIn),
    isIn ? UNTICKED : null,
    () => { if (!isIn) toast.success("Counted as in the balance", { action: { label: "Undo", onClick: () => void untick(payment.id) } }) },
  )
  return (
    <div>
      <CheckField label="Already in the balance" about={about} checked={isIn !== saving} disabled={saving || blocked} describedBy={help} onChecked={tick} />
      <p id={help} className="text-muted-foreground">Tick it once the balance you typed includes this bill.</p>
      <FormError>{error}</FormError>
    </div>
  )
}

function BillRow({ plan, payment, today }: { plan: RestockPlanData; payment: Payment; today: string }) {
  const { balance, shipments, names } = plan
  const source = balance?.source ?? null
  const { paidOn, dueOn } = payment
  const title = billTitle(payment, payment.batchId === null ? undefined : shipments[payment.batchId], names)

  return (
    <OpenRow
      id={payment.id}
      title={title}
      amount={millions(countedAmount(payment, source))}
      facts={[
        paidOn !== null ? `Paid ${dayText(paidOn, today)}`
          : dueOn <= today ? <strong key="now" className="text-[#9b2f1f]">Due now</strong>
          : dayText(dueOn, today),
      ]}
      status={isTakenOff(payment, source) ? null : billStatus(payment, plan, today)}
    >
      <BillDetails plan={plan} payment={payment} today={today} title={title} />
    </OpenRow>
  )
}

function BillDetails({ plan, payment, today, title }: { plan: RestockPlanData; payment: Payment; today: string; title: string }) {
  const { balance, shipments, notUpdated } = plan
  const source = balance?.source ?? null
  const { paidOn, dueOn, invoice, note, kind } = payment
  const shipment = payment.batchId === null ? undefined : shipments[payment.batchId]
  const amount = countedAmount(payment, source)
  // The balance has it: there is nothing left to do but undo that.
  const isDone = isTakenOff(payment, source)
  // Two of the same amount differ by their shipment or note.
  const about = [title, shipment && `ordered ${dayText(shipment.orderDate, today)}`, note, formatCurrency(amount)].filter(Boolean).join(", ")
  const wrong = isDone ? undefined : notUpdated[payment.id]
  const { work, report } = useWorkScope()
  const { saving, unsaved } = joinWork(work)
  const tick = { payment, about, blocked: saving || unsaved }

  return (
    <div className="grid gap-3.5 text-[13px]">
      <dl className="num grid gap-1">
        <Facts label="Amount" lines={[<strong key="amount">{formatCurrency(amount)}</strong>]} />
        <Facts label="Due" lines={[dayText(dueOn, today)]} />
        <Facts label="Ordered" lines={shipment ? [dayText(shipment.orderDate, today)] : []} />
        <Facts label="Invoice" lines={invoice ? [invoice] : []} />
        <Facts label="Note" lines={note && !title.startsWith(note) ? [note] : []} />
      </dl>
      {wrong && <p className="break-words font-semibold text-[#8a5212]">{notUpdatedText(wrong)}</p>}
      <WorkContext.Provider value={report}>
        {kind === "freight" && !isDone && <FreightBill plan={plan} payment={payment} goods={shipment} about={title} />}
      </WorkContext.Provider>
      {balance?.source === "pocket"
        ? (paidOn !== null || isDone) && <PocketMark {...tick} expensesThrough={balance.expensesThrough} today={today} />
        : (paidOn !== null || isDone) && <BalanceTick {...tick} />}
      {tick.blocked && paidOn !== null && <p className="text-muted-foreground">Save or cancel what you typed here before you change that.</p>}
      {!isDone && (
        <WorkContext.Provider value={report}>
          <div>
            <Opens
              button={paidOn !== null ? "Edit" : "Mark paid or edit"}
              about={title}
              variant={paidOn !== null ? "outline" : "secondary"}
              form={(close) => <PaymentForm plan={plan} payment={payment} today={today} onSaved={close} />}
            />
          </div>
        </WorkContext.Provider>
      )}
    </div>
  )
}

type MissingProps = { shipment: Shipment & { batchId: string; arrivedOn?: string | null }; names: Record<string, string>; today: string }

/** A shipment with a bill the plan does not know of, and the form to add it. */
function MissingBill({ id, shipment, names, today, what, children }: MissingProps & { id: string; what: string; children: ReactNode }) {
  const title = `${what}, ${goodsText(shipment.items, names)}`
  return (
    <OpenRow
      id={id}
      title={title}
      status={{ text: "No amount yet", tone: "warn" }}
      actions={(isOpen, fill) => !isOpen && (
        <Button type="button" variant="secondary" size="sm" onClick={fill}>Add amount<span className="sr-only">, {title}</span></Button>
      )}
    >
      <p className="mb-3 text-[13px] text-muted-foreground">
        {shipment.arrivedOn ? `Received ${dayText(shipment.arrivedOn, today)}` : "On its way"}, ordered {dayText(shipment.orderDate, today)}. The plan does not count this bill yet.
      </p>
      {children}
    </OpenRow>
  )
}

/** Starts with what the costs give now, if they do, and follows them until something is typed. */
function useMissingAmount(calculated: number | null) {
  const [typed, setTyped] = useState<string | null>(null)
  const start = calculated === null ? "" : String(calculated)
  const amount = typed ?? start
  return { amount, setAmount: setTyped, isTyped: amount !== start, isCalculated: calculated !== null && rupiahText(amount) === start }
}

function SupplierForm({ plan, shipment: { batchId, orderDate, items }, today }: Omit<MissingProps, "names"> & { plan: RestockPlanData }) {
  const { productRows: rows, freightRates: rates, names, settings } = plan
  const { amount, setAmount, isTyped, isCalculated } = useMissingAmount(
    calculatedBill("supplier", { items, shippingMode: null }, settings.default_forwarder, { rows, rates, names }),
  )
  // An order dated ahead is not paid yet.
  const start = orderDate <= today ? orderDate : ""
  const [paidOn, setPaidOn] = useState(start)
  const { saving, error, save } = useSave()
  useWork({ unsaved: isTyped || paidOn !== start })

  function submit(event: FormEvent) {
    event.preventDefault()
    save(
      () => savePayment({ batchId, kind: "supplier", amount: rupiahText(amount), dueOn: orderDate, paidOn: paidOn || null, note: null }),
      "Supplier bill added",
    )
  }

  return (
    <form onSubmit={submit} className="grid max-w-xl gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <RupiahField label="Supplier bill" value={amount} onValue={setAmount} help={isCalculated ? CALCULATED : "For the whole shipment, without freight."} required />
        <Field
          label="Paid on"
          type="date"
          min={oldestPaidDate(today)}
          max={today}
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value)}
          help="Clear it if you have not paid yet."
        />
      </div>
      <FormError>{error}</FormError>
      <div><SaveButton saving={saving}>Save supplier bill</SaveButton></div>
    </form>
  )
}

const PART = {
  packaging: { name: "Local packaging", saved: "Local packaging added", due: "Due around" },
  freight: { name: "Freight", saved: "Freight added", due: "Due when it lands, around" },
}

function CostForm({ plan, part, dueOn, shipment, today }: {
  plan: RestockPlanData; shipment: UnbilledShipment; part: "packaging" | "freight"; dueOn: string; today: string
}) {
  const { name, saved, due } = PART[part]
  // Packaging is paid before the goods land, so an older shipment's may be long paid.
  const [paidOn, setPaidOn] = useState("")
  const { productRows: rows, freightRates: rates, names, settings: { default_forwarder: usual } } = plan
  // Until he chooses one, it follows Settings.
  const [chosen, setForwarder] = useState<string | null>(null)
  const forwarder = chosen ?? usual
  const { amount, setAmount, isTyped, isCalculated } = useMissingAmount(calculatedBill(part, shipment, forwarder, { rows, rates, names }))
  const { saving, error, save } = useSave()
  useWork({ unsaved: isTyped || paidOn !== "" || forwarder !== usual })

  function submit(event: FormEvent) {
    event.preventDefault()
    save(
      () =>
        savePayment({
          batchId: shipment.batchId, kind: part, amount: rupiahText(amount), dueOn, paidOn: paidOn || null, note: null,
          forwarder: part === "freight" ? forwarder : null,
        }),
      saved,
    )
  }

  return (
    <>
      {/* Of freight the forwarder field says it, for the one that is chosen. */}
      {part === "packaging" && shipment.missing.length > 0 && (
        <p className="mb-3 break-words text-[13px]">It could not be worked out: {shipment.missing.join(". ")}.</p>
      )}
      <form onSubmit={submit} className="grid max-w-xl gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <RupiahField
            label={name}
            value={amount}
            onValue={setAmount}
            help={`${isCalculated ? CALCULATED : costHelp(part, null)} ${shipment.arrivedOn ? "Due" : due} ${dayText(dueOn, today)}.`}
            required
          />
          <Field
            label="Paid on"
            type="date"
            min={oldestPaidDate(today)}
            max={today}
            value={paidOn}
            onChange={(event) => setPaidOn(event.target.value)}
            help="Leave empty until you pay it."
          />
          {part === "freight" && (
            <ForwarderField
              plan={plan}
              own={usual}
              value={forwarder}
              onValue={setForwarder}
              effect={freightText(forwarder, billFreight({ boxes: null }, shipment, forwarder, { rows, rates, names }, false))}
            />
          )}
        </div>
        <FormError>{error}</FormError>
        <div><SaveButton saving={saving}>Save {name.toLowerCase()}</SaveButton></div>
      </form>
    </>
  )
}

/** What is to pay in one line, to the rupiah when it is opened. */
function Totals({ plan, today }: { plan: RestockPlanData; today: string }) {
  const text = billTotalsText(plan, today)
  if (text === null) return null
  const { due, later } = billsNow(plan.payments, today, plan.balance?.source ?? null)
  const exact = ({ count, amount }: typeof due) => (count === 0 ? [] : [`${formatCurrency(amount)} in ${count} ${count === 1 ? "bill" : "bills"}`])
  const left = uncountedText(plan)
  return (
    <ul className="glass-inset mb-2 rounded-[16px] px-4">
      {/* An amount stays on one line. */}
      <OpenRow id="totals" title={text.replaceAll("Rp ", "Rp\u00a0")} status={null}>
        <dl className="num grid gap-1.5 text-[13px]">
          <Facts label="Due now" lines={exact(due)} />
          <Facts label="Due later" lines={exact(later)} />
          <Facts
            label="Unpaid freight"
            lines={unpaidFreight(plan).map((total) => <Fragment key={total.forwarder}>{total.forwarder ?? "Forwarder not known"}: {forwarderTotalText(total)}</Fragment>)}
          />
          <Facts label="Not included" lines={left ? [left] : []} />
        </dl>
      </OpenRow>
    </ul>
  )
}

/** Those the balance shows, only to look at and to undo a wrong tick. */
function InBalance({ plan, today }: { plan: RestockPlanData; today: string }) {
  const { recentlyInBalance: payments } = plan
  const source = plan.balance?.source ?? null
  const { work, report } = useWorkScope()
  const status = rowStatus(work, null)
  if (payments.length === 0) return null
  return (
    <WorkContext.Provider value={report}>
      <details className="mt-5">
        <summary className="w-fit cursor-pointer rounded text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Already in the balance <span className="font-normal text-muted-foreground">({inBalanceText(payments.length, source, today)})</span>
          {status && <>{" "}<StatusTag status={status} /></>}
        </summary>
        <p className="mt-2 max-w-[68ch] text-[13px] text-muted-foreground">
          The plan does not take these off the balance again.
          {source === "pocket" ? " Open one and choose No if finance has not taken it off after all." : " Open one and untick it if the balance does not show it after all."}
        </p>
        <ul className="mt-1 divide-y divide-primary/[0.08]">
          {payments.map((payment) => <BillRow key={payment.id} plan={plan} payment={payment} today={today} />)}
        </ul>
      </details>
    </WorkContext.Provider>
  )
}

/** The Bills tab: those without an amount on top, because the plan does not count them, then what is due first. */
export function PlanPayments({ plan, today }: { plan: RestockPlanData; today: string }) {
  const { payments, names, settings } = plan
  const { unpaid, paid } = billList(payments)
  const missing = [
    ...plan.shipmentsWithoutPackaging.map((shipment) => ({ part: "packaging" as const, shipment })),
    ...plan.shipmentsWithoutFreight.map((shipment) => ({ part: "freight" as const, shipment })),
  ]
  const billRow = (payment: Payment) => <BillRow key={payment.id} plan={plan} payment={payment} today={today} />
  // One list, so that a bill keeps what is open in it when it is paid and moves down.
  const rows = [
    ...plan.shipmentsWithoutSupplierPayment.map((shipment) => (
      <MissingBill key={`supplier ${shipment.batchId}`} id={`supplier ${shipment.batchId}`} what={BILL_KIND.supplier} shipment={shipment} names={names} today={today}>
        <SupplierForm plan={plan} shipment={shipment} today={today} />
      </MissingBill>
    )),
    ...missing.map(({ part, shipment }) => (
      <MissingBill key={`${part} ${shipment.batchId}`} id={`${part} ${shipment.batchId}`} what={BILL_KIND[part]} shipment={shipment} names={names} today={today}>
        <CostForm plan={plan} part={part} shipment={shipment} dueOn={billDates(shipment.orderDate, settings, today, shipment.arrivedOn)[part]} today={today} />
      </MissingBill>
    )),
    ...unpaid.map(billRow),
    ...(paid.length > 0 ? [<RowHeading key="paid heading" title="Paid, not in the balance yet" count={paid.length} />] : []),
    ...paid.map(billRow),
  ]
  return (
    <GrowSection title="Bills">
      <KeepFocus>
        <Totals plan={plan} today={today} />
        {rows.length === 0 ? <p className="text-[14px]">Nothing to pay.</p> : <ul className="divide-y divide-primary/[0.08]">{rows}</ul>}
        <div className="mt-4">
          <Opens button="Add a bill" form={(close) => <PaymentForm plan={plan} today={today} onSaved={close} />} />
        </div>
        <InBalance plan={plan} today={today} />
      </KeepFocus>
    </GrowSection>
  )
}
