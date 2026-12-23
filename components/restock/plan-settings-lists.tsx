"use client"

import { useId, useState, type FormEvent } from "react"

import { Tag } from "@/components/grow/tag"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { deleteClosure, saveClosure, savePlanProduct } from "@/lib/actions/restock-plan"
import { freightPerUnit, missingFreight } from "@/lib/restock/freight"
import { rateTable } from "@/lib/restock/freight-rates"
import { toFreightProduct, toFreightRate } from "@/lib/restock/plan-bills"
import { isOnlyInside, orderSize, settingsRows } from "@/lib/restock/other-products"
import { parsePlanProduct } from "@/lib/restock/plan-forms"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { closureText, dayRange, dayText, missingText, rupiahText } from "@/lib/restock/plan-text"
import { toClosure, typedFreight } from "@/lib/restock/plan-view"
import type { RestockClosureRow, RestockPlanProductRow } from "@/lib/types/database.types"
import { formatCurrency } from "@/lib/utils"
import {
  CategoryField, CheckField, DeleteButton, Field, focusFirstError, FormError, NumberField, Opens, RupiahField, SaveButton, useSave,
} from "./plan-form-parts"

const typedNumber = (value: number | null) => (value === null ? "" : String(Number(value)))
const costText = (cost: number | null) => (cost === null ? "not entered" : formatCurrency(Number(cost)))

function ProductForm({ row, isNew, plan, onSaved }: { row: RestockPlanProductRow; isNew: boolean; plan: RestockPlanData; onSaved: () => void }) {
  // As it was when the form was opened: the page may be refreshed below it.
  const [opened] = useState({ isNew, size: orderSize(row) })
  const [isPlanned, setIsPlanned] = useState(row.is_planned)
  const [carton, setCarton] = useState(opened.size.carton)
  const [minimum, setMinimum] = useState(opened.size.smallest)
  const [supplier, setSupplier] = useState(typedNumber(row.supplier_cost))
  const [packaging, setPackaging] = useState(typedNumber(row.packaging_cost))
  const [category, setCategory] = useState(row.freight_category ?? "")
  const [pieces, setPieces] = useState(typedNumber(row.box_pieces))
  const [length, setLength] = useState(typedNumber(row.box_length_cm))
  const [width, setWidth] = useState(typedNumber(row.box_width_cm))
  const [height, setHeight] = useState(typedNumber(row.box_height_cm))
  const [boxVaries, setBoxVaries] = useState(row.box_varies)
  const [wrong, setWrong] = useState<{ field: string; error: string } | null>(null)
  const { saving, error, save } = useSave()

  const { names, freightRates, productRows, settings: { default_forwarder: forwarder } } = plan
  const rates = freightRates.map(toFreightRate)
  const { categories } = rateTable(rates, productRows.map((other) => other.freight_category), forwarder)
  const box = { category, boxPieces: pieces, boxLength: length, boxWidth: width, boxHeight: height, boxVaries }
  const freight = typedFreight(box, toFreightProduct(row, names), forwarder, rates)
  const errorAt = (field: string) => (wrong?.field === field ? wrong.error : undefined)

  function submit(event: FormEvent) {
    event.preventDefault()
    const input = {
      sku: row.sku, isNew: opened.isNew, isPlanned, cartonSize: carton, minQuantity: minimum, supplierCost: rupiahText(supplier), packagingCost: rupiahText(packaging), ...box,
    }
    const { error: problem, field } = parsePlanProduct(input)
    setWrong(problem !== undefined && field !== undefined ? { field, error: problem } : null)
    if (problem !== undefined && field !== undefined) return focusFirstError(event.currentTarget as HTMLElement)
    save(
      () => savePlanProduct(input),
      "Product saved",
      onSaved,
    )
  }

  return (
    <form onSubmit={submit} onInput={() => setWrong(null)} noValidate className="glass-inset grid gap-4 rounded-[16px] p-4">
      <CheckField label="Suggest orders for this product" checked={isPlanned} onChecked={setIsPlanned} />
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberField label="Units in a carton" value={carton} onValue={setCarton} help={opened.size.carton === "" ? "For example the same as “Pieces in a box” below." : undefined} error={errorAt("cartonSize")} />
        <NumberField label="Smallest order (units)" value={minimum} onValue={setMinimum} help={opened.size.carton === "" ? "In full cartons." : undefined} error={errorAt("minQuantity")} />
        <RupiahField label="Supplier cost of one" value={supplier} onValue={setSupplier} error={errorAt("supplierCost")} />
        <RupiahField label="Local packaging of one" value={packaging} onValue={setPackaging} help="Without freight." error={errorAt("packagingCost")} />
      </div>
      <fieldset className="grid gap-4 border-t border-primary/[0.1] pt-4">
        <legend className="float-left w-full text-[14.5px] font-bold">Box for freight</legend>
        {row.ships_inside && (
          <p className="text-[13px] text-muted-foreground">
            Ships inside the other boxes, where it adds no freight. This box only counts when it is sent alone.
          </p>
        )}
        <CategoryField label="Freight category" value={category} onValue={setCategory} categories={categories} error={errorAt("category")} />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <NumberField label="Pieces in a box" value={pieces} onValue={setPieces} required={false} error={errorAt("boxPieces")} />
          <NumberField label="Length (cm)" value={length} onValue={setLength} required={false} decimal error={errorAt("boxLength")} />
          <NumberField label="Width (cm)" value={width} onValue={setWidth} required={false} decimal error={errorAt("boxWidth")} />
          <NumberField label="Height (cm)" value={height} onValue={setHeight} required={false} decimal error={errorAt("boxHeight")} />
        </div>
        <CheckField label="Box size changes every time" checked={boxVaries} onChecked={setBoxVaries} />
        <output className="text-[14px]">
          {freight.missing === null ? (
            <>
              Freight for one piece: <strong className="num">{formatCurrency(Math.round(freight.perPiece))}</strong> with {forwarder}
              {boxVaries ? ", from the last box." : ", when the boxes are full."}
            </>
          ) : (
            <>Freight for one piece is not known: {freight.missing}.</>
          )}
        </output>
      </fieldset>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap items-center gap-3">
        <SaveButton saving={saving}>Save product</SaveButton>
        <span className="text-[13px] text-muted-foreground">Also marks the costs as checked today.</span>
      </div>
    </form>
  )
}

/** Marks the product that Settings was opened for. */
export const OPENED_PRODUCT = "data-opened-product"

/** `openSku`: the product to open the form of. */
export function ProductList({ plan, today, openSku }: { plan: RestockPlanData; today: string; openSku?: string }) {
  const { names, freightRates, settings } = plan
  const rates = freightRates.map(toFreightRate)
  const freightText = (row: RestockPlanProductRow) => {
    const cost = freightPerUnit(toFreightProduct(row, names), settings.default_forwarder, rates)
    return cost !== null ? formatCurrency(Math.round(cost)) : isOnlyInside(row) ? "inside other boxes" : "not known"
  }
  const freightLacks = (row: RestockPlanProductRow) =>
    isOnlyInside(row) ? "" : missingText(names[row.sku] ?? row.sku, missingFreight(toFreightProduct(row, names), settings.default_forwarder, rates))
  const boxText = ({ box_pieces: pieces, box_length_cm: length, box_width_cm: width, box_height_cm: height, freight_category: category }: RestockPlanProductRow) =>
    pieces === null ? null : `Boxes of ${pieces}, ${Number(length)} × ${Number(width)} × ${Number(height)} cm${category ? `, ${category}` : ""}`
  return (
    <ul className="divide-y divide-primary/[0.1]">
      {settingsRows(plan, today).map(({ row, isNew }) => {
        const name = names[row.sku] ?? row.sku
        return (
          <li key={row.sku} className="py-4 first:pt-0 last:pb-0" {...(row.sku === openSku && { [OPENED_PRODUCT]: "" })}>
            <Opens button={isNew ? "Set up" : "Edit"} about={name} initiallyOpen={row.sku === openSku} form={(close) => <ProductForm row={row} isNew={isNew} plan={plan} onSaved={close} />}>
              <div className="min-w-0 flex-1 basis-52 text-[13px] text-muted-foreground">
                <p className="flex flex-wrap items-center gap-2 text-[14.5px] font-bold text-foreground">
                  {name} {isNew ? <Tag variant="secondary">New</Tag> : !row.is_planned && <Tag variant="secondary">Orders off</Tag>}
                </p>
                <p className="num mt-0.5">Supplier {costText(row.supplier_cost)} · packaging {costText(row.packaging_cost)} · freight {freightText(row)}</p>
                {orderSize(row).carton === ""
                  ? <p>Carton and smallest order not entered</p>
                  : <p>Cartons of {row.carton_size}, at least {row.min_quantity} · costs checked {dayText(row.costs_checked_on, today)}</p>}
                {boxText(row) && <p className="num">{boxText(row)}</p>}
                {!isNew && freightLacks(row) && <p className="font-semibold text-[#8a5212]">Freight cannot be worked out: {freightLacks(row)}.</p>}
              </div>
            </Opens>
          </li>
        )
      })}
    </ul>
  )
}

const KINDS: { value: RestockClosureRow["kind"]; label: string }[] = [
  { value: "supplier_closed", label: "Factory closed" },
  { value: "delivery_closed", label: "No deliveries" },
  { value: "demand", label: "Busy sales period" },
]

/** Without a row, adds one. */
function ClosureForm({ row, onSaved }: { row?: RestockClosureRow; onSaved: () => void }) {
  const [name, setName] = useState(row?.name ?? "")
  const [kind, setKind] = useState<RestockClosureRow["kind"]>(row?.kind ?? "supplier_closed")
  const [start, setStart] = useState(row?.start_date ?? "")
  const [end, setEnd] = useState(row?.end_date ?? "")
  const [uplift, setUplift] = useState(String(row?.uplift_percent ?? 0))
  const [isConfirmed, setIsConfirmed] = useState(row?.is_confirmed ?? false)
  const { saving, error, save } = useSave()
  const kindId = useId()

  function submit(event: FormEvent) {
    event.preventDefault()
    save(
      () =>
        saveClosure({
          id: row?.id, name, kind, startDate: start, endDate: end, upliftPercent: kind === "demand" ? uplift : 0, isConfirmed,
        }),
      row ? "Closure saved" : "Closure added",
      onSaved,
    )
  }

  return (
    <form onSubmit={submit} className="glass-inset grid gap-4 rounded-[16px] p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" value={name} onChange={(event) => setName(event.target.value)} required />
        <div className="grid content-start gap-2">
          <Label htmlFor={kindId}>What happens</Label>
          <Select value={kind} onValueChange={(next) => setKind(next as RestockClosureRow["kind"])}>
            <SelectTrigger id={kindId}><SelectValue /></SelectTrigger>
            <SelectContent>
              {KINDS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Field label="First day" type="date" value={start} onChange={(event) => setStart(event.target.value)} required />
        <Field label="Last day" type="date" min={start || undefined} value={end} onChange={(event) => setEnd(event.target.value)} required />
        {kind === "demand" && <NumberField label="Extra sales expected (%)" value={uplift} onValue={setUplift} help="0 plans with your usual sales." />}
      </div>
      <CheckField label="These dates are confirmed" checked={isConfirmed} onChecked={setIsConfirmed} />
      <FormError>{error}</FormError>
      <div className="flex flex-wrap gap-2">
        <SaveButton saving={saving}>{row ? "Save closure" : "Add closure"}</SaveButton>
        {row && <DeleteButton what="closure" saving={saving} onDelete={() => save(() => deleteClosure(row.id), "Closure deleted", onSaved)} />}
      </div>
    </form>
  )
}

export function ClosureList({ rows, today, stopDaysBefore }: { rows: RestockClosureRow[]; today: string; stopDaysBefore: number }) {
  return (
    <div className="grid gap-5">
      <Opens button="Add a closure" form={(close) => <ClosureForm onSaved={close} />} />
      <ul className="divide-y divide-primary/[0.1]">
        {rows.map((row) => (
          <li key={row.id} className="py-4 first:pt-0 last:pb-0">
            <Opens button="Edit" about={row.name} form={(close) => <ClosureForm row={row} onSaved={close} />}>
              <div className="min-w-0 flex-1 basis-52 text-[13px] text-muted-foreground">
                <p className="flex flex-wrap items-center gap-2 text-[14.5px] font-bold text-foreground">
                  {dayRange(row.start_date, row.end_date, today)}
                  {row.end_date < today ? <Tag variant="secondary">Over</Tag> : !row.is_confirmed && <Tag variant="warning">Estimate</Tag>}
                </p>
                <p className="mt-0.5">{closureText(toClosure(row), stopDaysBefore)}</p>
              </div>
            </Opens>
          </li>
        ))}
      </ul>
    </div>
  )
}
