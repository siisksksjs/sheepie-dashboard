"use client"

import { useRouter } from "next/navigation"
import { PackagePlus } from "lucide-react"
import { useId, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { GrowSection, Warning } from "@/components/grow/data-note"
import { ListingThumb } from "@/components/listing-thumb"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { deleteRestock, markRestockArrived, updateRestock } from "@/lib/actions/restock"
import { goodsText } from "@/lib/restock/bill-rows"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { ARRIVAL_NO_ANSWER, costHelp, dayText, notUpdatedText, productLabel, REMOVE_SHIPMENT } from "@/lib/restock/plan-text"
import { shipmentArrivalText } from "@/lib/restock/plan-timeline"
import { addNotice, freightBill, readFreightBill, startingMode } from "@/lib/restock/plan-view"
import { CHECK_DATES, hasForwarderDate, orderedText, stageOf, stages, whereText } from "@/lib/restock/shipping-legs"
import { canTrack, sizeNotes, trackingNote } from "@/lib/restock/tracking"
import type { Product, RestockTrackingRow, ShippingMode } from "@/lib/types/database.types"
import { formatCurrency, getJakartaToday } from "@/lib/utils"
import { ForwarderDate, ForwarderDateForm } from "./forwarder-date"
import { Facts, KeepFocus, OpenRow, RowHeading } from "./open-row"
import { Field, FormError, RupiahField } from "./plan-form-parts"
import { ShipmentsUnavailable } from "./plan-boundary"
import { createEmptyItem, Notice, shippingModeOptions, type RestockItemForm, type RestockRow } from "./restock-form"
import { useWork } from "./row-work"
import { Tracking } from "./tracking"

type Plan = RestockPlanData | null | undefined
/** Without `receipts` the tracking is not there, or could not be loaded. */
type Shipment = RestockRow & { receipts?: RestockTrackingRow[] }

/** The plan's name, with the colour. The plan may not be there. */
const nameOf = ({ sku, product_name: name, variant }: RestockRow["items"][number], plan: Plan) => plan?.names[sku] ?? productLabel(name, variant)

const goodsOf = ({ items, vendor }: RestockRow, plan: Plan) =>
  items.length === 0
    ? vendor || "Shipment without products"
    : goodsText(items, Object.fromEntries(items.map((item) => [item.sku, nameOf(item, plan)])))

/** Receives the goods into stock, with the freight bill if it has come. */
function ArrivalForm({ shipment, about, plan, today, onArrived }: {
  shipment: RestockRow; about: string; plan: Plan; today: string; onArrived: (notice: string | undefined) => void
}) {
  const router = useRouter()
  const [isArriving, startArrivalTransition] = useTransition()
  const [typedDate, setTypedDate] = useState("")
  const [cost, setCost] = useState({ amount: "", paidOn: "" })
  const [error, setError] = useState<string | null>(null)
  const paidOnInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const bill = freightBill(plan, shipment.id)
  const takesCost = bill.state !== "paid" && bill.state !== "several"
  const lacksPackaging = plan?.shipmentsWithoutPackaging.some(({ batchId }) => batchId === shipment.id) ?? false
  useWork({ error: error !== null, saving: isArriving, unsaved: typedDate !== "" || cost.amount !== "" || cost.paidOn !== "" })

  const typeCost = (fields: Partial<typeof cost>) => {
    setError(null)
    setCost({ ...cost, ...fields })
  }

  const receive = () => {
    const read = readFreightBill({
      bill,
      ...cost,
      dateUnreadable: paidOnInput.current?.validity.badInput ?? false,
      orderDate: shipment.order_date,
      today,
    })
    setError(read.error ?? null)
    if (!read.cost) return

    startArrivalTransition(async () => {
      const result = await markRestockArrived({
        batch_id: shipment.id,
        arrival_date: typedDate || getJakartaToday(),
        ...read.cost,
      }).catch(() => null)

      // The typed fields stay: it is not known whether the stock was received.
      if (!result) return setError(ARRIVAL_NO_ANSWER)
      if (!result.success) return setError(result.error || "The shipment could not be received")
      toast.success("Shipment received")
      onArrived(result.notice)
      router.refresh()
    })
  }

  const billsLink = <a href="#restock-payments" className="font-semibold underline">Bills</a>

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="grid content-start gap-2">
          <Label htmlFor={id}>Arrived at your warehouse on</Label>
          <Input id={id} type="date" value={typedDate || getJakartaToday()} onChange={(event) => setTypedDate(event.target.value)} />
        </div>
        {takesCost && (
          <>
            <RupiahField
              label="Freight"
              value={cost.amount}
              onValue={(amount) => typeCost({ amount })}
              help={bill.state === "open"
                ? `${costHelp("freight", bill)} Leave empty to keep it.`
                : `Optional. ${costHelp("freight", null)}`}
            />
            <Field
              ref={paidOnInput}
              label="Freight paid on"
              type="date"
              min={shipment.order_date}
              max={today}
              value={cost.paidOn}
              onChange={(event) => typeCost({ paidOn: event.target.value })}
              help="Leave empty until it is paid."
            />
          </>
        )}
      </div>
      {bill.state === "missing" && (
        <Warning>No freight is recorded for this shipment, so the plan will not count that bill unless you enter it here, or later under Bills.</Warning>
      )}
      {bill.state === "open" && bill.notUpdated && <Warning>{notUpdatedText(bill.notUpdated)}</Warning>}
      {bill.state === "open" && bill.counted && <Warning>Waiting for a corrected freight invoice. {bill.counted}</Warning>}
      {lacksPackaging && (
        <Warning>No local packaging is recorded for this shipment, so the plan does not count that bill. Enter it under {billsLink}, before or after you receive it.</Warning>
      )}
      {bill.state === "paid" && <p className="text-[13px] text-muted-foreground">The freight bill of this shipment is already paid.</p>}
      {bill.state === "several" && (
        <p className="text-[13px] text-muted-foreground">
          This shipment has more than one unpaid freight bill. Receiving it does not change them: check them under {billsLink}.
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">Got fewer pieces? Close this and press Edit first.</p>
      <FormError>{error}</FormError>
      <div>
        <Button type="button" size="sm" onClick={receive} disabled={isArriving}>
          {isArriving ? "Receiving…" : "Add to stock"}<span className="sr-only">, {about}</span>
        </Button>
      </div>
    </div>
  )
}

const toForm = (shipment: RestockRow) => ({
  orderDate: shipment.order_date,
  mode: startingMode(shipment.shipping_mode),
  vendor: shipment.vendor ?? "",
  notes: shipment.notes ?? "",
  items: shipment.items.length > 0
    ? shipment.items.map(({ id, sku, quantity, unit_cost }): RestockItemForm => ({ id, sku, quantity, unit_cost: String(unit_cost) }))
    : [createEmptyItem()],
})

function EditForm({ shipment, products, onCancel, onSaved }: {
  shipment: RestockRow; products: Product[]; onCancel: () => void; onSaved: (notice: string | undefined) => void
}) {
  const [isSaving, startSaveTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [start] = useState(() => toForm(shipment))
  const [form, setForm] = useState(start)
  const id = useId()
  useWork({ error: error !== null, saving: isSaving, unsaved: JSON.stringify(form) !== JSON.stringify(start) })

  const type = (fields: Partial<typeof form>) => setForm((current) => ({ ...current, ...fields }))
  const typeItem = (itemId: string, fields: Partial<RestockItemForm>) =>
    setForm((current) => ({ ...current, items: current.items.map((item) => (item.id === itemId ? { ...item, ...fields } : item)) }))
  const removeItem = (itemId: string) =>
    setForm((current) => (current.items.length === 1 ? current : { ...current, items: current.items.filter((item) => item.id !== itemId) }))

  const save = () => {
    setError(null)

    startSaveTransition(async () => {
      const result = await updateRestock({
        batch_id: shipment.id,
        order_date: form.orderDate,
        shipping_mode: form.mode,
        account_id: shipment.account_id,
        vendor: form.vendor || null,
        notes: form.notes || null,
        items: form.items.map((item) => ({
          sku: item.sku,
          quantity: item.quantity,
          unit_cost: item.unit_cost === "" ? null : Number(item.unit_cost),
        })),
      }).catch(() => null)

      if (!result) return setError("No answer came back. Refresh the page to see if it was saved.")
      if (!result.success) return setError(result.error || "The shipment could not be saved")
      toast.success("Shipment saved")
      onSaved(result.notice)
    })
  }

  return (
    <div className="glass-inset grid gap-4 rounded-[16px] p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-date`}>China Order Date *</Label>
          <Input id={`${id}-date`} type="date" value={form.orderDate} onChange={(event) => type({ orderDate: event.target.value })} required autoFocus />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-mode`}>Shipping Mode *</Label>
          <Select value={form.mode} onValueChange={(value) => type({ mode: value as ShippingMode })}>
            <SelectTrigger id={`${id}-mode`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {shippingModeOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-vendor`}>Vendor</Label>
          <Input id={`${id}-vendor`} value={form.vendor} onChange={(event) => type({ vendor: event.target.value })} placeholder="Supplier name" />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-notes`}>Notes</Label>
          <Textarea id={`${id}-notes`} value={form.notes} onChange={(event) => type({ notes: event.target.value })} placeholder="Optional shipping notes or problem context" />
        </div>
      </div>

      <div className="space-y-3 border-t pt-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold">Restock Items *</p>
          <Button type="button" variant="outline" size="sm" onClick={() => type({ items: [...form.items, createEmptyItem()] })}>
            <PackagePlus className="mr-2 h-4 w-4" />
            Add Item
          </Button>
        </div>

        {form.items.map((item) => (
          <div key={item.id} className="grid items-end gap-3 md:grid-cols-[1.5fr_0.7fr_0.9fr_auto]">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-sku-${item.id}`}>Product *</Label>
              <Select value={item.sku} onValueChange={(sku) => typeItem(item.id, { sku })}>
                <SelectTrigger id={`${id}-sku-${item.id}`}><SelectValue placeholder="Select product" /></SelectTrigger>
                <SelectContent>
                  {products.map((product) => <SelectItem key={product.id} value={product.sku}>{product.sku} - {product.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-quantity-${item.id}`}>Qty *</Label>
              <Input
                id={`${id}-quantity-${item.id}`}
                type="number"
                min="1"
                value={item.quantity}
                onChange={(event) => typeItem(item.id, { quantity: parseInt(event.target.value, 10) || 0 })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-cost-${item.id}`}>Unit Cost</Label>
              <Input
                id={`${id}-cost-${item.id}`}
                type="number"
                min="0"
                step="0.01"
                placeholder="Optional, 0 uses product cost"
                value={item.unit_cost}
                onChange={(event) => typeItem(item.id, { unit_cost: event.target.value })}
              />
            </div>
            <Button type="button" variant="ghost" onClick={() => removeItem(item.id)}>Remove</Button>
          </div>
        ))}
      </div>

      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={save} disabled={isSaving}>{isSaving ? "Saving…" : "Save changes"}</Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={isSaving}>Cancel</Button>
      </div>
    </div>
  )
}

/** Asks once more before it deletes. */
function RemoveShipment({ shipment, onKeep, onRemoved }: { shipment: RestockRow; onKeep: () => void; onRemoved: () => void }) {
  const [isDeleting, startDeleteTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  useWork({ error: error !== null, saving: isDeleting })

  const remove = () => {
    setError(null)

    startDeleteTransition(async () => {
      const result = await deleteRestock({ batch_id: shipment.id }).catch(() => null)
      if (!result) return setError("No answer came back. Refresh the page to see if it was removed.")
      if (!result.success) return setError(result.error || "The shipment could not be removed")
      toast.success("Shipment removed")
      onRemoved()
    })
  }

  return (
    <div className="grid gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-3">
      <p className="max-w-[68ch] text-sm text-destructive">{REMOVE_SHIPMENT}</p>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" size="sm" onClick={remove} disabled={isDeleting}>{isDeleting ? "Removing…" : "Yes, remove it"}</Button>
        <Button type="button" variant="outline" size="sm" onClick={onKeep} disabled={isDeleting} autoFocus>Keep it</Button>
      </div>
    </div>
  )
}

/** Its words are partly the forwarder's, so one of them can be longer than the row. */
const DIFFERENCE = "max-w-[68ch] break-words pb-2 text-[13px] font-semibold text-[#8a5212]"

type RowProps = {
  shipment: Shipment
  products: Product[]
  images: Record<string, string>
  plan: Plan
  today: string
  onArrived: (shipment: RestockRow, notice: string | undefined) => void
  /** After the day at the China warehouse was saved or cleared. */
  onDated: (shipment: RestockRow, receivedOn: string | null) => void
}

function ShipmentRow({ shipment, products, images, plan, today, onArrived, onDated }: RowProps) {
  const router = useRouter()
  /** What the opened row shows in place of its two buttons. */
  const [task, setTask] = useState<"edit" | "remove" | null>(null)
  const [isDating, setDating] = useState(false)
  const [isReceiving, setReceiving] = useState(false)
  const [notices, setNotices] = useState<string[]>([])
  const datingId = useId()
  const receivingId = useId()
  const goods = goodsOf(shipment, plan)
  const about = `${goods}, ordered ${dayText(shipment.order_date, today)}`
  const lacksChinaDate = hasForwarderDate(shipment) && !shipment.forwarder_received_date
  const where = whereText(shipment, today)
  const isDelivered = stageOf(shipment).id === "delivered"
  const arrival = isDelivered ? null : shipmentArrivalText(shipment.order_date, plan)
  const { vendor, notes, items, shipping_mode: mode, receipts } = shipment
  const oldTracking = receipts ? trackingNote(receipts, today) : null
  // One line on the closed row, the others in the opened one.
  const [difference, ...moreDifferences] = receipts ? sizeNotes(receipts, shipment, plan) : []

  return (
    <OpenRow
      id={shipment.id}
      title={goods}
      facts={[
        where === CHECK_DATES ? <strong key="where" className="text-[#8a5212]">{where}</strong> : where,
        ...(arrival ? [arrival] : []),
        ...(oldTracking ? [<strong key="tracking" className="text-[#8a5212]">{oldTracking}</strong>] : []),
      ]}
      status={null}
      actions={() => task === null && (
        <>
          {lacksChinaDate && (
            <Button type="button" variant="secondary" size="sm" aria-expanded={isDating} aria-controls={datingId} onClick={() => setDating(!isDating)}>
              {isDating ? "Cancel" : "Arrived at China warehouse"}<span className="sr-only">, {about}</span>
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" aria-expanded={isReceiving} aria-controls={receivingId} onClick={() => setReceiving(!isReceiving)}>
            {isReceiving ? "Close" : "Receive"}<span className="sr-only">, {about}</span>
          </Button>
        </>
      )}
      below={
        <>
          {difference && <p className={DIFFERENCE}>{difference}</p>}
          {notices.map((notice, index) => (
            <div key={`${index} ${notice}`} className="pb-3">
              <Notice onDismiss={() => setNotices((unread) => unread.filter((_, i) => i !== index))}>{notice}</Notice>
            </div>
          ))}
          <div id={datingId} hidden={!isDating || !lacksChinaDate || task !== null} className="glass-inset mb-3 rounded-[16px] p-4">
            {isDating && lacksChinaDate && (
              <ForwarderDateForm shipment={shipment} onSaved={(receivedOn) => { setDating(false); onDated(shipment, receivedOn) }} />
            )}
          </div>
          {/* Kept while it is closed, with what was typed in it. */}
          <div id={receivingId} hidden={!isReceiving || task !== null} className="glass-inset mb-3 rounded-[16px] p-4">
            <ArrivalForm shipment={shipment} about={about} plan={plan} today={today} onArrived={(notice) => onArrived(shipment, notice)} />
          </div>
        </>
      }
    >
      {task === "edit" ? (
        <EditForm
          shipment={shipment}
          products={products}
          onCancel={() => setTask(null)}
          onSaved={(notice) => {
            setTask(null)
            setNotices((unread) => addNotice(unread, notice))
            router.refresh()
          }}
        />
      ) : (
        <div className="grid gap-3.5 text-[13px]">
          {moreDifferences.length > 0 && <div className="-mt-1">{moreDifferences.map((text) => <p key={text} className={DIFFERENCE}>{text}</p>)}</div>}
          <ul className="grid gap-2">
            {items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-3">
                  <ListingThumb src={images[`${item.sku}:single`]} name={item.product_name} sku={item.sku} size={42} />
                  <span className="min-w-0">
                    <span className="block break-words font-semibold">{nameOf(item, plan)}</span>
                    <span className="num block text-muted-foreground">{item.quantity} units · {item.sku}</span>
                  </span>
                </span>
                <span className="num flex-none">{formatCurrency(item.total_cost)}</span>
              </li>
            ))}
          </ul>
          <dl className="num grid gap-1">
            <Facts label="Ordered" lines={[orderedText(shipment.order_date, today)]} />
            <Facts label="Sent by" lines={mode ? [mode === "sea" ? "Sea" : "Air"] : []} />
            <Facts label="Vendor" lines={vendor ? [vendor] : []} />
            <Facts label="Notes" lines={notes ? [notes] : []} />
          </dl>
          {receipts && (receipts.length > 0 || canTrack(shipment.id, plan)) && (
            <Tracking batchId={shipment.id} receipts={receipts} about={about} today={today} keepsDate={!lacksChinaDate} />
          )}
          {!lacksChinaDate && <ForwarderDate shipment={shipment} about={about} today={today} onSaved={(receivedOn) => onDated(shipment, receivedOn)} />}
          {task === "remove" ? (
            <RemoveShipment shipment={shipment} onKeep={() => setTask(null)} onRemoved={() => router.refresh()} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setTask("edit")}>Edit<span className="sr-only"> {about}</span></Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setTask("remove")}>Delete<span className="sr-only"> {about}</span></Button>
            </div>
          )}
        </div>
      )}
    </OpenRow>
  )
}

/** The On the way tab: the shipments by where they are. `shipments` is null, and `lacksTracking` true, when they could not be loaded. */
export function OnTheWay({ shipments, lacksTracking, plan, today, ...rest }: Pick<RowProps, "products" | "images" | "plan" | "today"> & {
  shipments: Shipment[] | null; lacksTracking: boolean
}) {
  /** By shipment: each one has left the list, and with it the place to say it. */
  const [notices, setNotices] = useState<{ id: string; text: string }[]>([])
  /** For whoever does not see a row change its place. */
  const [moved, setMoved] = useState("")

  function tellMove(shipment: Shipment, receivedOn: string | null) {
    const stage = stageOf({ ...shipment, forwarder_received_date: receivedOn })
    if (stage !== stageOf(shipment)) setMoved(`${goodsOf(shipment, plan)} is now under ${stage.label}.`)
  }
  function tellArrival(shipment: RestockRow, notice: string | undefined) {
    if (!notice) return
    const text = `${notice} It was ${goodsOf(shipment, plan)}, ordered ${dayText(shipment.order_date, today)}.`
    setNotices((current) => [...current, { id: shipment.id, text }])
  }

  // One list, so that a shipment keeps what is open in it when it moves to another group.
  const rows = stages(shipments ?? []).flatMap((stage) => [
    <RowHeading key={stage.id} title={stage.label} count={stage.shipments.length} />,
    ...stage.shipments.map((shipment) => (
      <ShipmentRow key={shipment.id} shipment={shipment} plan={plan} today={today} onArrived={tellArrival} onDated={tellMove} {...rest} />
    )),
  ])

  return (
    <GrowSection title="On the way">
      <p role="status" className="sr-only">{moved}</p>
      <KeepFocus>
        {notices.map(({ id, text }) => (
          <div key={id} className="mb-3">
            <Notice onDismiss={() => setNotices((current) => current.filter((other) => other.id !== id))}>{text}</Notice>
          </div>
        ))}
        {lacksTracking && rows.length > 0 && (
          <div className="mb-3">
            <Warning>The tracking could not be loaded, so goods may be further than shown. Reload the page.</Warning>
          </div>
        )}
        {shipments === null ? <ShipmentsUnavailable /> : rows.length === 0 ? <p className="text-[14px]">Nothing is on the way.</p> : <ul className="divide-y divide-primary/[0.08]">{rows}</ul>}
      </KeepFocus>
    </GrowSection>
  )
}
