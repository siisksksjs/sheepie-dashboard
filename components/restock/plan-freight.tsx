"use client"

import { AlertTriangle } from "lucide-react"
import { useId, useRef, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { savePackedBoxes, setPaymentDisputed } from "@/lib/actions/restock-plan"
import { freightCost } from "@/lib/restock/freight"
import { rateTable } from "@/lib/restock/freight-rates"
import { hasBoxErrors, needsCategory, readPackedBoxes, startingLines, type BoxErrors, type BoxLineInput } from "@/lib/restock/packed-boxes"
import { freightCheck, goodsProducts, toFreightRate } from "@/lib/restock/plan-bills"
import type { Payment } from "@/lib/restock/plan-money"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { boxesText, countedText, gapText, PIECES_CHANGED } from "@/lib/restock/plan-text"
import { formatCurrency } from "@/lib/utils"
import { useWork } from "./row-work"
import { CategoryField, CheckField, FieldError, focusFirstError, FormError, NumberField, Opens, SaveButton, useSave } from "./plan-form-parts"

type Goods = RestockPlanData["shipments"][string]

/** The shipment has other freight bills, so a calculation for all of it is not for this one. */
export const isSharedFreight = ({ payments, recentlyInBalance }: RestockPlanData, { batchId }: Payment): boolean =>
  batchId !== null && [...payments, ...recentlyInBalance].filter((other) => other.kind === "freight" && other.batchId === batchId).length > 1

/** Those with a price, and the one the bill has. `effect` says what the choice changes. */
export function ForwarderField({ plan, own, value, onValue, effect }: {
  plan: RestockPlanData; own: string; value: string; onValue: (forwarder: string) => void; effect: string | null
}) {
  const id = useId()
  const names = [...new Set([...plan.freightRates.map((rate) => rate.forwarder), own])].sort()
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>Forwarder</Label>
      <Select value={value} onValueChange={onValue}>
        <SelectTrigger id={id} aria-describedby={`${id}-effect`}><SelectValue /></SelectTrigger>
        <SelectContent>
          {names.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
      <output id={`${id}-effect`} className="num break-words text-[13px] text-muted-foreground">{effect ?? "Who carries this shipment."}</output>
    </div>
  )
}

type Line = BoxLineInput & { key: number }
const NO_ERRORS: BoxErrors = { lines: [], form: null }

function BoxForm({ plan, payment, goods, forwarder, onSaved }: {
  plan: RestockPlanData; payment: Payment; goods: Goods; forwarder: string; onSaved: () => void
}) {
  const { productRows, freightRates, names, settings } = plan
  const products = goodsProducts(goods.items, { rows: productRows, names })
  const rates = freightRates.map(toFreightRate)
  const known = rateTable(rates, productRows.map((row) => row.freight_category), settings.default_forwarder).categories
  const [lines, setLines] = useState<Line[]>(() => startingLines(goods.items, products, payment.boxes).map((line, key) => ({ ...line, key })))
  const [categories, setCategories] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<BoxErrors>(NO_ERRORS)
  const nextKey = useRef(lines.length)
  const form = useRef<HTMLFormElement>(null)
  const [isTyped, setTyped] = useState(false)
  const { saving, error, save } = useSave()
  useWork({ error: hasBoxErrors(errors), unsaved: isTyped })
  const id = useId()

  const read = readPackedBoxes(lines, categories, goods.items, products, known)
  const result = read.boxes && freightCost(
    goods.items,
    forwarder,
    products.map((product) => ({ ...product, category: read.categories.find(({ sku }) => sku === product.sku)?.category ?? product.category })),
    rates,
    read.boxes,
  )
  const inside = products.length > 1 ? products.filter((product) => product.shipsInside && !lines.some((line) => line.skus.includes(product.sku))) : []

  function submit(event: FormEvent) {
    event.preventDefault()
    setErrors(read.errors ?? NO_ERRORS)
    if (read.errors) return focusFirstError(event.currentTarget as HTMLElement)
    save(
      () => savePackedBoxes({ id: payment.id, lines: lines.map(({ skus, boxes, lengthCm, widthCm, heightCm }) => ({ skus, boxes, lengthCm, widthCm, heightCm })), categories }),
      "Boxes saved",
      onSaved,
    )
  }

  function change(key: number, values: Partial<BoxLineInput>) {
    setTyped(true)
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...values } : line)))
    // Only of the fields that changed; the rest still need a look.
    setErrors((current) => ({
      form: "skus" in values ? null : current.form,
      lines: current.lines.map((line, i) =>
        lines[i]?.key === key ? Object.fromEntries(Object.entries(line).filter(([field]) => !(field in values) && !("skus" in values && field === "category"))) : line),
    }))
  }
  function add() {
    setTyped(true)
    const only = products.length === 1 ? [products[0].sku] : []
    const key = nextKey.current++
    setLines((current) => [...current, { key, skus: only, boxes: "", lengthCm: "", widthCm: "", heightCm: "" }])
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-line="${key}"] button, [data-line="${key}"] input`)?.focus())
  }
  function remove(index: number) {
    setTyped(true)
    setLines((current) => current.filter((_, i) => i !== index))
    setErrors(({ lines: old }) => ({ form: null, lines: old.filter((_, i) => i !== index) }))
    form.current?.querySelector<HTMLElement>("[data-add]")?.focus()
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="glass-inset grid gap-4 rounded-[16px] p-4">
      <p className="max-w-[62ch] text-[13px] text-muted-foreground">
        Copy the supplier&apos;s packing list: one part for each box size.
        {products.length > 1 && " If products share a box, tick them together and count the box once."}
      </p>
      {inside.length > 0 && (
        <p className="max-w-[62ch] text-[13px] text-muted-foreground">
          {inside.map((product) => product.name).join(", ")} can stay unticked when packed inside the other boxes. If it came in a box of its own, add that box size.
        </p>
      )}
      {lines.map((line, i) => {
        const wrong = errors.lines[i] ?? {}
        return (
          <fieldset key={line.key} data-line={line.key} className="grid min-w-0 gap-3 border-t border-primary/[0.1] pt-4">
            <legend className="float-left w-full text-[14px] font-bold">{lines.length > 1 ? `Box size ${i + 1}` : "Boxes"}</legend>
            {products.length === 1 ? (
              <p className="text-[13px]">{products[0].name}</p>
            ) : (
              <div>
                <p className="text-[13px] font-semibold">In these boxes</p>
                <div className="flex flex-wrap gap-x-5">
                  {products.map(({ sku, name }) => (
                    <CheckField
                      key={sku}
                      label={name ?? sku}
                      about={`box size ${i + 1}`}
                      checked={line.skus.includes(sku)}
                      invalid={wrong.skus !== undefined}
                      describedBy={wrong.skus ? `${id}-skus-${line.key}` : undefined}
                      onChecked={(checked) => change(line.key, { skus: checked ? [...line.skus, sku] : line.skus.filter((other) => other !== sku) })}
                    />
                  ))}
                </div>
              </div>
            )}
            <FieldError id={`${id}-skus-${line.key}`}>{wrong.skus}</FieldError>
            {needsCategory(line.skus, products).map(({ sku, name }) => (
              <CategoryField
                key={sku}
                label={`Freight category of ${name}`}
                value={categories[sku] ?? ""}
                onValue={(category) => {
                  setTyped(true)
                  setCategories((current) => ({ ...current, [sku]: category }))
                  setErrors((current) => ({ ...current, lines: current.lines.map((other) => ({ ...other, category: undefined })) }))
                }}
                categories={known}
                help="It sets the price per m³, and is kept for this product."
                error={categories[sku]?.trim() ? undefined : wrong.category}
              />
            ))}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <NumberField label="Number of boxes" value={String(line.boxes)} onValue={(boxes) => change(line.key, { boxes })} error={wrong.boxes} />
              <NumberField label="Length (cm)" value={String(line.lengthCm)} onValue={(lengthCm) => change(line.key, { lengthCm })} decimal error={wrong.lengthCm} />
              <NumberField label="Width (cm)" value={String(line.widthCm)} onValue={(widthCm) => change(line.key, { widthCm })} decimal error={wrong.widthCm} />
              <NumberField label="Height (cm)" value={String(line.heightCm)} onValue={(heightCm) => change(line.key, { heightCm })} decimal error={wrong.heightCm} />
            </div>
            {lines.length > 1 && (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => remove(i)}>Remove<span className="sr-only"> box size {i + 1}</span></Button>
              </div>
            )}
          </fieldset>
        )
      })}
      <div><Button data-add type="button" variant="outline" size="sm" onClick={add}>Add another box size</Button></div>
      <output className="text-[14px]">
        {!result ? "The freight shows here once every box is filled in."
          : result.amount === null ? `The freight is not known: ${result.missing.join(". ")}.`
          : <>Freight for these boxes: <strong className="num">{formatCurrency(result.amount)}</strong> with {forwarder}.</>}
      </output>
      <FormError>{errors.form ?? error}</FormError>
      <div className="flex flex-wrap gap-2">
        <SaveButton saving={saving}>Save boxes</SaveButton>
        {payment.boxes !== null && (
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => save(() => savePackedBoxes({ id: payment.id, lines: [], categories: {} }), "Back to the usual boxes", onSaved)}>
            Use the usual boxes
          </Button>
        )}
      </div>
    </form>
  )
}

/** A freight bill beside what it should be, with the boxes behind it. */
export function FreightBill({ plan, payment, goods, about }: { plan: RestockPlanData; payment: Payment; goods: Goods | undefined; about: string }) {
  const { productRows: rows, freightRates, names, settings } = plan
  const { saving, error, save } = useSave()
  const noteId = useId()
  const check = freightCheck(payment, goods, settings.default_forwarder, { rows, rates: freightRates, names }, isSharedFreight(plan, payment))
  const { forwarder, calculated, billed, gap, unknown } = check
  const { isDisputed, isEstimate, boxes } = payment
  const counted = countedText(payment)
  const mayDispute = isDisputed || (!isEstimate && payment.paidOn === null)

  return (
    <div className="grid gap-2.5 text-[13px]">
      <dl className="grid max-w-md grid-cols-2 gap-4">
        <div>
          <dt className="text-muted-foreground">Calculated</dt>
          <dd className="num text-[14.5px] font-semibold">{calculated === null ? "Not known" : formatCurrency(calculated)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{forwarder} billed</dt>
          <dd className="num text-[14.5px] font-semibold">{billed === null ? "No bill yet" : formatCurrency(billed)}</dd>
        </div>
      </dl>
      {gap !== null && (
        <p className="flex items-start gap-1.5 text-[14px] font-semibold text-[#8a5212]">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 flex-none" />
          <span>{gapText(forwarder, gap)}</span>
        </p>
      )}
      {/* An estimate says this in its own line. */}
      {!isEstimate && unknown.length > 0 && (
        <p className="break-words">{calculated === null ? "It could not be worked out" : "Worked out earlier. It cannot be repeated now"}: {unknown.join(". ")}.</p>
      )}
      {!isEstimate && unknown.length === 0 && calculated === null && goods && <p>Not worked out yet. Save the bill below to compare.</p>}
      {boxes !== null && (boxes.length === 0
        ? <p className="flex items-start gap-1.5 font-semibold text-[#8a5212]"><AlertTriangle aria-hidden className="mt-0.5 size-4 flex-none" />{PIECES_CHANGED}</p>
        : <ul className="num">{boxesText(boxes, names).map((line, i) => <li key={i} className="break-words">Packed: {line}</li>)}</ul>)}
      {mayDispute && (
        <div>
          <CheckField
            label="Waiting for a corrected invoice"
            about={about}
            checked={isDisputed !== saving}
            disabled={saving}
            describedBy={noteId}
            onChecked={(checked) => save(() => setPaymentDisputed(payment.id, checked), checked ? "Marked as waiting for a corrected invoice" : "No longer waiting for a corrected invoice")}
          />
          <p id={noteId} className="text-muted-foreground">The higher amount stays reserved.{counted && <strong className="num text-foreground"> {counted}</strong>}</p>
        </div>
      )}
      <FormError>{error}</FormError>
      {goods && goods.shippingMode !== "air" && (
        <div>
          <Opens
            button={boxes?.length ? "Change the packed boxes" : "Type the packed boxes"}
            about={`of ${about}`}
            form={(close) => <BoxForm plan={plan} payment={payment} goods={goods} forwarder={forwarder} onSaved={close} />}
          />
        </div>
      )}
    </div>
  )
}
