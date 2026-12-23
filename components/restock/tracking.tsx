"use client"

import { ExternalLink } from "lucide-react"
import { useRef, useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { checkTracking, removeReceipt, saveReceipt } from "@/lib/actions/restock-plan"
import { dayText } from "@/lib/restock/plan-text"
import { checkedText, STEPS, trackingPage } from "@/lib/restock/tracking"
import type { RestockTrackingRow } from "@/lib/types/database.types"
import { Field, FormError, Opens, useSave } from "./plan-form-parts"
import { useWork } from "./row-work"

function ReceiptForm({ batchId, onSaved }: { batchId: string; onSaved: () => void }) {
  const [typed, setTyped] = useState("")
  const { saving, error, save } = useSave()
  useWork({ unsaved: typed !== "" })

  function submit(event: FormEvent) {
    event.preventDefault()
    save(() => saveReceipt({ batchId, receipt: typed }), "Receipt number saved", onSaved)
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-3 sm:max-w-[320px]">
      <Field
        label="Receipt number"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoCapitalize="characters"
        spellCheck={false}
        className="num"
        help="The number Antara gave for this shipment, such as ABCD1234."
        required
      />
      <FormError>{error}</FormError>
      <div><Button type="submit" variant="secondary" size="sm" disabled={saving}>{saving ? "Saving and checking…" : "Save number"}</Button></div>
    </form>
  )
}

function Receipt({ row, today, keepsDate }: { row: RestockTrackingRow; today: string; keepsDate: boolean }) {
  const { saving, error, save } = useSave()
  const { receipt, problem } = row
  const steps = STEPS.flatMap(({ column, label }) => (row[column] ? [{ label, date: row[column] }] : []))

  return (
    <li className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="num font-semibold">Receipt {receipt}</span>
        <a href={trackingPage(receipt)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold underline">
          Antara&apos;s page<ExternalLink aria-hidden className="size-3.5" /><span className="sr-only"> for {receipt}, opens in a new tab</span>
        </a>
        <Button
          type="button" variant="link" size="sm" className="h-auto px-0 py-1 text-[13px]" disabled={saving}
          onClick={() => save(() => removeReceipt(receipt), keepsDate ? "Receipt number removed. The China warehouse date stays: check it." : "Receipt number removed")}
        >
          {saving ? "Removing…" : "Remove"}<span className="sr-only"> {receipt}</span>
        </Button>
      </div>
      {steps.length > 0 && (
        <ol className="num grid gap-0.5">
          {steps.map(({ label, date }) => (
            <li key={label} className="grid grid-cols-[60px_minmax(0,1fr)] gap-x-2"><span className="text-muted-foreground">{dayText(date, today)}</span>{label}</li>
          ))}
        </ol>
      )}
      <p className="num text-muted-foreground">{checkedText(row.checked_at, today)}</p>
      {problem && <p className="max-w-[68ch] text-[#8a5212]">{problem}</p>}
      <FormError>{error}</FormError>
    </li>
  )
}

/** It saves nothing of his, so its error is said here and not on the row as something that was not saved. */
function CheckNow({ batchId, about }: { batchId: string; about: string }) {
  const [checking, startChecking] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const place = useRef<HTMLDivElement>(null)

  function check() {
    setError(null)
    startChecking(async () => {
      const result = await checkTracking(batchId).catch(() => null)
      if (result?.success) {
        toast.success("Tracking checked")
        return
      }
      const problem = result?.error ?? "No answer came back. Refresh the page."
      // Its row was closed meanwhile, so nobody sees it there.
      if (!place.current?.checkVisibility()) {
        toast.error("Tracking could not be checked", { description: `${about}: ${problem}`, duration: Infinity, closeButton: true })
      }
      setError(problem)
    })
  }

  return (
    <div ref={place} className="grid gap-2">
      <div>
        <Button type="button" variant="outline" size="sm" disabled={checking} onClick={check}>
          {checking ? "Checking…" : "Check now"}<span className="sr-only">, {about}</span>
        </Button>
      </div>
      <FormError>{error}</FormError>
    </div>
  )
}

/** What the forwarder's tracking says of one shipment. `about` names it, `keepsDate`: it has a China warehouse date. */
export function Tracking({ batchId, receipts, about, today, keepsDate }: {
  batchId: string; receipts: RestockTrackingRow[]; about: string; today: string; keepsDate: boolean
}) {
  return (
    <div className="grid gap-3">
      {receipts.length > 0 && (
        <ul className="grid gap-3">
          {receipts.map((row) => <Receipt key={row.receipt} row={row} today={today} keepsDate={keepsDate} />)}
        </ul>
      )}
      <div>
        <Opens
          button={receipts.length === 0 ? "Add receipt number" : "Add another number"}
          about={`to ${about}`}
          form={(close) => <ReceiptForm batchId={batchId} onSaved={close} />}
        >
          {receipts.length === 0 ? <p className="font-semibold">No receipt number yet</p> : <CheckNow batchId={batchId} about={about} />}
        </Opens>
      </div>
    </div>
  )
}
