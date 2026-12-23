"use client"

import { useId } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { refreshFinancePocket, setPocketTick } from "@/lib/actions/restock-plan"
import type { Payment } from "@/lib/restock/plan-money"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { cashText, pocketUseText, readText, shareText } from "@/lib/restock/plan-text"
import { FormError, useSave } from "./plan-form-parts"

export function RefreshFinance() {
  const { saving, error, save } = useSave()
  return (
    <div className="grid justify-items-start gap-2">
      <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => save(refreshFinancePocket, "Finance balance read")}>
        {saving ? "Reading…" : "Refresh now"}
      </Button>
      <FormError>{error}</FormError>
    </div>
  )
}

/** Above the typed balance in Settings: what finance last said, and which of the two counts. */
export function FinanceBalance({ plan, today }: { plan: RestockPlanData; today: string }) {
  const { pocket } = plan
  return (
    <section className="grid gap-3 border-b border-primary/[0.1] pb-5 text-[13px]">
      <h3 className="font-body text-[15px] font-bold">Finance&apos;s balance</h3>
      {pocket ? (
        <div className="grid gap-1.5">
          <p className="num text-[14px] font-semibold">{readText(pocket, today)}</p>
          <p>{pocketUseText({ ...plan, pocket }, today)}</p>
          <p>{cashText(pocket)}</p>
          <p>Share for stock: <strong className="num">{shareText(pocket.sharePercent, pocket)}</strong>. It follows finance at every reading.</p>
        </div>
      ) : (
        <p>Finance&apos;s balance has not been read yet. Until then the plan uses the balance you type below.</p>
      )}
      <RefreshFinance />
    </section>
  )
}

const TICKS = [
  { key: "auto", tick: null, label: "Look in finance's expenses" },
  { key: "yes", tick: true, label: "Yes, it is taken off" },
  { key: "no", tick: false, label: "No. I will change it myself." },
]

/** The owner's word over what the readings found. The payment may move to the other list, so the message is the way back. */
export function PocketTickField({ payment, about, blocked = false }: { payment: Payment; about: string; blocked?: boolean }) {
  const id = useId()
  const { saving, error, save } = useSave()
  const chosen = TICKS.find(({ tick }) => tick === payment.pocketTick) ?? TICKS[0]

  async function undo() {
    const result = await setPocketTick(payment.id, payment.pocketTick).catch(() => null)
    if (result?.success) toast.success("Changed back")
    else toast.error(result?.error ?? "No answer came back. Refresh the page to see if it was undone.")
  }

  function choose(key: string) {
    const next = TICKS.find((option) => option.key === key)
    if (!next || next === chosen) return
    save(() => setPocketTick(payment.id, next.tick), null, () =>
      toast.success("Bill saved", { description: next.label, action: { label: "Undo", onClick: () => void undo() } }))
  }

  return (
    <div className="grid w-full max-w-[280px] gap-1.5">
      <Label htmlFor={id} className="text-[13px]">
        Taken off finance&apos;s balance?<span className="sr-only"> {about}</span>
      </Label>
      <Select value={chosen.key} onValueChange={choose} disabled={saving || blocked}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>
          {TICKS.map(({ key, label }) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
        </SelectContent>
      </Select>
      <FormError>{error}</FormError>
    </div>
  )
}
