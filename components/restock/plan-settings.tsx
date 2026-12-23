"use client"

import { useRef, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { saveManualBalance, savePlanSettings } from "@/lib/actions/restock-plan"
import type { PlanSettingsInput } from "@/lib/restock/plan-forms"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { balanceHelp, rupiahText, shareText, tickedPaymentText } from "@/lib/restock/plan-text"
import { averageText, type AverageLegs } from "@/lib/restock/shipping-legs"
import type { RestockPlanSettingsRow } from "@/lib/types/database.types"
import { Field, FormError, NumberField, RupiahField, SaveButton, useSave } from "./plan-form-parts"
import { FinanceBalance } from "./plan-finance"
import { FreightSettings } from "./plan-settings-freight"
import { ClosureList, OPENED_PRODUCT, ProductList } from "./plan-settings-lists"

export type SettingsPart = "balance" | "products" | "freight" | "closures" | "rules"

const PARTS: { key: SettingsPart; label: string }[] = [
  { key: "balance", label: "Balance" },
  { key: "products", label: "Products" },
  { key: "freight", label: "Freight" },
  { key: "closures", label: "Closures" },
  { key: "rules", label: "Rules" },
]

const toInput = (row: RestockPlanSettingsRow): PlanSettingsInput => ({
  sharePercent: row.share_percent,
  minBalance: Number(row.min_balance),
  targetDays: row.target_days,
  leadDays: row.lead_days,
  slowLeadDays: row.slow_lead_days,
  stopDaysBefore: row.stop_days_before,
  nextTransferOn: row.next_transfer_on,
  transferEveryDays: row.transfer_every_days,
})

export function BalanceForm({ plan, today }: { plan: RestockPlanData; today: string }) {
  const [amount, setAmount] = useState("")
  const { saving, error, save } = useSave()
  const { settings, nextTransfer, tickedByTyping: ticked, shipments, names } = plan
  const { manual_balance: last, manual_balance_on: lastOn } = settings

  function submit(event: FormEvent) {
    event.preventDefault()
    save(() => saveManualBalance(rupiahText(amount)), "Balance saved", () => setAmount(""))
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <RupiahField
        label="Stock account balance today"
        negative
        value={amount}
        onValue={setAmount}
        help={balanceHelp({
          last: last !== null && lastOn !== null ? { amount: Number(last), on: lastOn } : null,
          nextTransferOn: nextTransfer?.date ?? null,
          today,
        })}
        required
      />
      {ticked.length > 0 && (
        <div className="grid gap-1.5 text-[13px]">
          <p>Saving counts these as already taken out of this amount:</p>
          <ul className="num list-disc space-y-1 pl-5 font-semibold">
            {ticked.map((payment) => (
              <li key={payment.id} className="break-words">
                {tickedPaymentText(payment, payment.batchId === null ? undefined : shipments[payment.batchId], names, today)}
              </li>
            ))}
          </ul>
          <p>If you have not paid one yet, clear its paid date under Bills first.</p>
        </div>
      )}
      <FormError>{error}</FormError>
      <div><SaveButton saving={saving}>Save balance</SaveButton></div>
    </form>
  )
}

const TYPED_ONLY = "Only for a balance you type. Finance's money comes on the 1st of each month."

function TransfersForm({ plan }: { plan: RestockPlanData }) {
  const { settings } = plan
  const [nextOn, setNextOn] = useState(plan.nextTransfer?.date ?? settings.next_transfer_on)
  const [every, setEvery] = useState(String(settings.transfer_every_days))
  const [share, setShare] = useState(String(settings.share_percent))
  const [lowest, setLowest] = useState(String(Number(settings.min_balance)))
  const { saving, error, save } = useSave()

  function submit(event: FormEvent) {
    event.preventDefault()
    save(
      () =>
        savePlanSettings({
          ...toInput(settings), nextTransferOn: nextOn, transferEveryDays: every, sharePercent: share, minBalance: rupiahText(lowest),
        }),
      "Transfers saved",
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-4 border-t border-primary/[0.1] pt-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Next transfer on" type="date" value={nextOn} onChange={(event) => setNextOn(event.target.value)} help={TYPED_ONLY} required />
        <NumberField label="Days between transfers" value={every} onValue={setEvery} help={TYPED_ONLY} />
        <NumberField label="Share of the payout for stock (%)" value={share} onValue={setShare} help={plan.pocket ? `Not in use: the share is ${shareText(plan.pocket.sharePercent, plan.pocket)}. This one is only the fallback without a reading.` : "Only the fallback: once finance's balance is read, its share is used."} />
        <RupiahField label="Lowest balance to keep" value={lowest} onValue={setLowest} help="Anything below this counts as short." required />
      </div>
      <FormError>{error}</FormError>
      <div><SaveButton saving={saving}>Save transfers</SaveButton></div>
    </form>
  )
}

function RulesForm({ settings }: { settings: RestockPlanSettingsRow }) {
  const [lead, setLead] = useState(String(settings.lead_days))
  const [slow, setSlow] = useState(String(settings.slow_lead_days))
  const [target, setTarget] = useState(String(settings.target_days))
  const [stop, setStop] = useState(String(settings.stop_days_before))
  const { saving, error, save } = useSave()

  function submit(event: FormEvent) {
    event.preventDefault()
    save(
      () => savePlanSettings({ ...toInput(settings), leadDays: lead, slowLeadDays: slow, targetDays: target, stopDaysBefore: stop }),
      "Rules saved",
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberField label="Usual days by sea" value={lead} onValue={setLead} help="From the order to your warehouse." />
        <NumberField label="Slow days by sea" value={slow} onValue={setSlow} help="The plan also checks what a slow shipment would lose." />
        <NumberField label="Days of stock to aim for" value={target} onValue={setTarget} />
        <NumberField label="Days to stop before a factory closure" value={stop} onValue={setStop} help="Orders this close to it would not leave in time." />
      </div>
      <FormError>{error}</FormError>
      <div><SaveButton saving={saving}>Save rules</SaveButton></div>
    </form>
  )
}

/** What the shipments really took. Only to look at. */
function MeasuredDays({ averages }: { averages: AverageLegs[] | null }) {
  if (averages === null) return null
  return (
    <div className="grid gap-1.5 border-t border-primary/[0.1] pt-5 text-[13px]">
      <p className="text-sm font-semibold">Average days so far</p>
      {averages.length === 0 && <p>No shipment has all three dates yet.</p>}
      {averages.map((average) => <p key={average.mode}>{averageText(average)}</p>)}
      <p className="text-muted-foreground">The plan still uses the shipping days above.</p>
    </div>
  )
}

/** `part` is the open tab, or null while closed: other places on the card open it too. `sku`: the product it is opened for. */
export function PlanSettings({ plan, averages, today, part, onPart, sku }: {
  plan: RestockPlanData; averages: AverageLegs[] | null; today: string; part: SettingsPart | null; onPart: (part: SettingsPart | null) => void
  sku?: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const opener = useRef<Element | null>(null)

  function focusProduct(event: Event) {
    opener.current = document.activeElement
    const fields = [...document.querySelectorAll<HTMLInputElement>(`[${OPENED_PRODUCT}] input:not([type="checkbox"])`)]
    const field = fields.find(({ value }) => value === "") ?? fields.at(0)
    if (part !== "products" || !field) return
    event.preventDefault()
    field.focus()
    field.closest("li")?.scrollIntoView({ block: "start" })
  }

  /** Back to where it was opened, without a jump to the top of the page. */
  function focusOpener(event: Event) {
    event.preventDefault()
    const from = opener.current
    const back = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : trigger.current
    back?.focus({ preventScroll: true })
  }

  return (
    <Dialog open={part !== null} onOpenChange={(open) => onPart(open ? "balance" : null)}>
      <DialogTrigger asChild>
        <Button ref={trigger} variant="outline" size="sm">Settings</Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[88dvh] overflow-y-auto sm:max-w-[640px]"
        onOpenAutoFocus={focusProduct}
        onCloseAutoFocus={focusOpener}
      >
        <DialogHeader>
          <DialogTitle>Restock plan settings</DialogTitle>
          <DialogDescription>Each part is saved with its own button. The plan changes right after.</DialogDescription>
        </DialogHeader>
        <Tabs value={part ?? "balance"} onValueChange={(next) => onPart(next as SettingsPart)} className="min-w-0">
          {/* All five fit a narrow phone: a tab out of sight would not be found. */}
          <TabsList aria-label="Settings" className="max-sm:w-full max-sm:justify-between">
            {PARTS.map(({ key, label }) => <TabsTrigger key={key} value={key} className="px-1.5 text-[13px] sm:px-3 sm:text-sm">{label}</TabsTrigger>)}
          </TabsList>
          {/* Kept in place, so that looking at another part does not lose what was typed. */}
          <TabsContent forceMount value="balance" className="mt-5 grid gap-6 data-[state=inactive]:hidden">
            <FinanceBalance plan={plan} today={today} />
            <BalanceForm plan={plan} today={today} />
            <TransfersForm plan={plan} />
          </TabsContent>
          <TabsContent forceMount value="products" className="mt-5 data-[state=inactive]:hidden">
            <ProductList plan={plan} today={today} openSku={sku} />
          </TabsContent>
          <TabsContent forceMount value="freight" className="mt-5 min-w-0 data-[state=inactive]:hidden">
            <FreightSettings plan={plan} />
          </TabsContent>
          <TabsContent forceMount value="closures" className="mt-5 data-[state=inactive]:hidden">
            <ClosureList rows={plan.closures} today={today} stopDaysBefore={plan.settings.stop_days_before} />
          </TabsContent>
          <TabsContent forceMount value="rules" className="mt-5 grid gap-6 data-[state=inactive]:hidden">
            <RulesForm settings={plan.settings} />
            <MeasuredDays averages={averages} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
