"use client"

import { useRef, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { setForwarderReceived } from "@/lib/actions/restock"
import { jakartaDate } from "@/lib/grow/dates"
import { dayText } from "@/lib/restock/plan-text"
import { CHECK_DATES, hasForwarderDate, legsText, receivedProblem, type ShipmentDates } from "@/lib/restock/shipping-legs"
import { cn } from "@/lib/utils"
import { Field, focusFirstError, FormError, Opens, useSave } from "./plan-form-parts"
import { useWork } from "./row-work"

type Shipment = ShipmentDates & { id: string }

export function ForwarderDateForm({ shipment, onSaved }: { shipment: Shipment; onSaved: (receivedOn: string | null) => void }) {
  const stored = shipment.forwarder_received_date ?? null
  // Read when the form opens: the page may have been left open overnight.
  const [today] = useState(() => jakartaDate(new Date()))
  const start = stored ?? (shipment.restock_status === "arrived" ? "" : today)
  const [date, setDate] = useState(start)
  const [problem, setProblem] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const { saving, error, save } = useSave()
  useWork({ error: problem !== null, unsaved: date !== start })

  const send = (receivedOn: string | null, message: string) =>
    save(() => setForwarderReceived({ batch_id: shipment.id, received_on: receivedOn }), message, () => onSaved(receivedOn))

  function submit(event: FormEvent) {
    event.preventDefault()
    const found = receivedProblem(date, shipment, today)
    setProblem(found)
    if (found === null) send(date, "China warehouse date saved")
    else if (form.current) focusFirstError(form.current)
  }

  // The buttons stay light: the dark one of this row receives the stock.
  return (
    <form ref={form} onSubmit={submit} noValidate className="grid gap-3">
      <Field
        label="Arrived at China warehouse on"
        type="date"
        min={shipment.order_date}
        max={shipment.arrival_date !== null && shipment.arrival_date < today ? shipment.arrival_date : today}
        value={date}
        onChange={(event) => { setProblem(null); setDate(event.target.value) }}
        error={problem ?? undefined}
        help="The forwarder's warehouse. This does not add stock."
        required
      />
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" size="sm" disabled={saving}>{saving ? "Saving…" : "Save date"}</Button>
        {stored && (
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => send(null, "China warehouse date cleared")}>
            Clear date
          </Button>
        )}
      </div>
    </form>
  )
}

/** How long the seller and the shipping took, and the way to change the day between them. `about` names the shipment. */
export function ForwarderDate({ shipment, about, today, onSaved }: {
  shipment: Shipment; about: string; today: string; onSaved?: (receivedOn: string | null) => void
}) {
  if (!hasForwarderDate(shipment)) return null
  const { forwarder_received_date: receivedOn } = shipment
  const text = legsText(shipment, today)

  return (
    <div>
      <Opens
        button={receivedOn ? "Edit date" : "Add date"}
        about={`at the China warehouse, ${about}`}
        form={(close) => <ForwarderDateForm shipment={shipment} onSaved={(saved) => { close(); onSaved?.(saved) }} />}
      >
        {text && (
          <div className="min-w-0 text-[13px]">
            <p className={cn("font-semibold", text === CHECK_DATES && "text-[#8a5212]")}>{text}</p>
            {receivedOn && <p className="text-muted-foreground">At China warehouse {dayText(receivedOn, today)}</p>}
          </div>
        )}
      </Opens>
    </div>
  )
}
