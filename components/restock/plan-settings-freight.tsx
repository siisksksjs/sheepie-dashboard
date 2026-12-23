"use client"

import { useId, useRef, useState, type FormEvent } from "react"

import { Tag } from "@/components/grow/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { saveFreightRates, saveFreightSettings } from "@/lib/actions/restock-plan"
import { cellKey, rateTable, readRateDraft, type Added, type LowRate } from "@/lib/restock/freight-rates"
import { toFreightRate } from "@/lib/restock/plan-bills"
import { parseFreightSettings } from "@/lib/restock/plan-forms"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { rupiahText } from "@/lib/restock/plan-text"
import { formatCurrency } from "@/lib/utils"
import { CheckField, FieldError, focusFirstError, FormError, NumberField, SaveButton, useSave } from "./plan-form-parts"

function UsualForwarderForm({ plan }: { plan: RestockPlanData }) {
  const { settings, freightRates } = plan
  const [forwarder, setForwarder] = useState(settings.default_forwarder)
  const [packagingDays, setPackagingDays] = useState(String(settings.packaging_days))
  const [freightDays, setFreightDays] = useState(String(settings.freight_days))
  const [wrong, setWrong] = useState<{ field: string; error: string } | null>(null)
  const { saving, error, save } = useSave()
  const id = useId()
  // The chosen one stays in the list, also after its last price was removed.
  const forwarders = [...new Set([...freightRates.map((rate) => rate.forwarder), settings.default_forwarder, forwarder])].sort()
  const errorAt = (field: string) => (wrong?.field === field ? wrong.error : undefined)

  function submit(event: FormEvent) {
    event.preventDefault()
    const input = { defaultForwarder: forwarder, packagingDays, freightDays }
    const { error: problem, field } = parseFreightSettings(input)
    setWrong(problem !== undefined ? { field: field ?? "", error: problem } : null)
    if (problem !== undefined) return focusFirstError(event.currentTarget as HTMLElement)
    save(() => saveFreightSettings(input), "Freight settings saved")
  }

  return (
    <form onSubmit={submit} onInput={() => setWrong(null)} noValidate className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2 sm:col-span-2">
          <Label htmlFor={id}>Your usual forwarder</Label>
          <Select value={forwarder} onValueChange={setForwarder}>
            <SelectTrigger id={id} aria-describedby={`${id}-help`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {forwarders.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <FieldError>{errorAt("defaultForwarder")}</FieldError>
          <p id={`${id}-help`} className="text-[13px] text-muted-foreground">
            For new shipments and the next order. Bills you already have keep their forwarder: change it in the bill itself.
          </p>
        </div>
        <NumberField
          label="Packaging is paid, days after the order"
          value={packagingDays}
          onValue={setPackagingDays}
          error={errorAt("packagingDays")}
          help="Never later than arrival."
        />
        <NumberField
          label="Freight is paid, days after arrival"
          value={freightDays}
          onValue={setFreightDays}
          error={errorAt("freightDays")}
          help="0 is on the day it arrives."
        />
      </div>
      <p className="text-[13px] text-muted-foreground">Bills you already have keep their due dates.</p>
      <FormError>{error}</FormError>
      <div><SaveButton saving={saving}>Save forwarder and days</SaveButton></div>
    </form>
  )
}

const priceText = (price: number | undefined) => (price === undefined ? "" : price.toLocaleString("id-ID"))
/** Dots where they belong, so that a missing zero shows. What is not a price stays as typed. */
const withDots = (text: string) => {
  const digits = rupiahText(text)
  return /^\d+$/.test(digits) ? priceText(Number(digits)) : text
}

function RateTableForm({ plan }: { plan: RestockPlanData }) {
  const { settings: { default_forwarder: usual }, freightRates, productRows } = plan
  const [forwarders, setForwarders] = useState<Added[]>([])
  const [categories, setCategories] = useState<Added[]>([])
  const [cells, setCells] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  /** The very low prices of the last try, and those of them that were confirmed. */
  const [low, setLow] = useState<LowRate[]>([])
  const [confirmed, setConfirmed] = useState<Record<string, number>>({})
  const { saving, error, save } = useSave()
  const added = useRef(0)
  const form = useRef<HTMLFormElement>(null)
  const id = useId()

  const rates = freightRates.map(toFreightRate)
  const productCategories = productRows.map((row) => row.freight_category)
  const table = rateTable(rates, productCategories, usual)
  const rows = [...table.forwarders.map((name) => ({ key: name, name, isNew: false })), ...forwarders.map((row) => ({ ...row, isNew: true }))]
  const columns = [...table.categories.map((name) => ({ key: name, name, isNew: false })), ...categories.map((column) => ({ ...column, isNew: true }))]
  const valueOf = (key: string) => cells[key] ?? priceText(table.prices[key])

  function submit(event: FormEvent) {
    event.preventDefault()
    const read = readRateDraft({ forwarders, categories, cells, confirmed }, rates, productCategories, usual)
    setErrors(read.errors ?? {})
    setLow((current) => [...current.filter(({ key, ratePerM3 }) => confirmed[key] === ratePerM3), ...(read.low ?? [])])
    if (!read.changes) return focusFirstError(event.currentTarget as HTMLElement)
    const changes = read.changes.map(({ ratePerM3, ...change }) => ({ ...change, price: ratePerM3 }))
    save(() => saveFreightRates(changes), "Prices saved", () => {
      setCells({})
      forgetLow()
      setForwarders([])
      setCategories([])
    })
  }

  function forgetLow(key?: string) {
    setLow((current) => current.filter((rate) => key !== undefined && rate.key !== key))
    setConfirmed((current) => Object.fromEntries(Object.entries(current).filter(([other]) => key !== undefined && other !== key)))
  }
  function confirm({ key, ratePerM3 }: LowRate, isRight: boolean) {
    setConfirmed((current) => ({ ...current, [key]: isRight ? ratePerM3 : 0 }))
    if (isRight) clearErrors(key)
  }
  function clearErrors(...keys: string[]) {
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([other]) => !keys.includes(other))))
  }
  function type(row: string, column: string, text: string) {
    const key = cellKey(row, column)
    setCells((current) => ({ ...current, [key]: text }))
    // What is being added may only have lacked a price.
    clearErrors(key, row, column)
    forgetLow(key)
  }
  /** Its key cannot be a name: those have no line break. */
  function add(kind: "row" | "column") {
    added.current += 1
    const next = { key: `new\n${added.current}`, name: "" }
    if (kind === "row") setForwarders((current) => [...current, next])
    else setCategories((current) => [...current, next])
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-added="${added.current}"]`)?.focus())
  }
  function rename(key: string, name: string) {
    const change = (list: Added[]) => list.map((item) => (item.key === key ? { ...item, name } : item))
    setForwarders(change)
    setCategories(change)
    // They name it.
    forgetLow()
    clearErrors(key)
  }
  function drop(key: string) {
    setForwarders((current) => current.filter((row) => row.key !== key))
    setCategories((current) => current.filter((column) => column.key !== key))
    setCells((current) => Object.fromEntries(Object.entries(current).filter(([cell]) => !cell.startsWith(`${key}\n`) && !cell.endsWith(`\n${key}`))))
    setErrors({})
    forgetLow()
    form.current?.querySelector<HTMLElement>("[data-add]")?.focus()
  }

  const nameField = ({ key, name }: Added, what: "Forwarder" | "Category") => {
    const errorId = `${id}-${key.replace("\n", "-")}`
    return (
      <div className="grid gap-1 text-left font-normal">
        <Input
          data-added={key.slice(4)}
          value={name}
          onChange={(event) => rename(key, event.target.value)}
          placeholder={what}
          aria-label={`Name of the new ${what.toLowerCase()}`}
          aria-invalid={errors[key] ? true : undefined}
          aria-describedby={errors[key] ? errorId : undefined}
          autoComplete="off"
          className="h-10 px-2.5"
        />
        <FieldError id={errorId}>{errors[key]}</FieldError>
        <Button type="button" variant="link" size="sm" className="h-auto w-fit px-1 py-0.5 text-[13px] underline" onClick={() => drop(key)}>
          Remove<span className="sr-only"> the new {what.toLowerCase()} {name}</span>
        </Button>
      </div>
    )
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className="grid gap-4 border-t border-primary/[0.1] pt-5">
      <div>
        <h3 className="font-body text-[16px] font-bold">Price per m³</h3>
        <p id={`${id}-help`} className="mt-1 text-[13px] text-muted-foreground">
          In rupiah, by sea. Clear a price to remove it. An empty box means no price, never free.
        </p>
      </div>
      {/* Wider than the dialog with many categories: then only the table scrolls. */}
      <div className="-mx-1 overflow-x-auto px-1 pb-2" role="region" aria-label="Price per m³ by forwarder and category" tabIndex={0}>
        <table className="w-full border-separate border-spacing-x-1.5 border-spacing-y-1.5 text-[14px]" aria-describedby={`${id}-help`}>
          <thead>
            <tr className="text-left align-bottom">
              <th scope="col" className="sticky -left-1 z-[1] pl-1 w-[84px] min-w-[84px] bg-background text-[13px] font-semibold text-muted-foreground">Forwarder</th>
              {columns.map((column) => (
                <th key={column.key} scope="col" className="min-w-[104px] text-right text-[13px] font-semibold text-muted-foreground">
                  {column.isNew ? nameField(column, "Category") : <span className="break-words pr-2.5">{column.name}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="align-top">
                <th scope="row" className="sticky -left-1 z-[1] pl-1 min-w-[84px] bg-background text-left font-semibold">
                  {row.isNew ? nameField(row, "Forwarder") : (
                    <span className="grid justify-items-start gap-0.5 break-words pt-2.5 leading-tight">{row.name}{row.name === usual && <Tag variant="secondary">Usual</Tag>}</span>
                  )}
                </th>
                {columns.map((column, i) => {
                  const key = cellKey(row.key, column.key)
                  const errorId = `${id}-error-${rows.indexOf(row)}-${i}`
                  return (
                    <td key={column.key}>
                      <Input
                        inputMode="numeric"
                        autoComplete="off"
                        value={valueOf(key)}
                        onChange={(event) => type(row.key, column.key, event.target.value)}
                        onBlur={() => cells[key] !== undefined && setCells((current) => ({ ...current, [key]: withDots(current[key] ?? "") }))}
                        placeholder="No price"
                        aria-label={`${row.name || "New forwarder"}, ${column.name || "new category"}, price per m³ in rupiah`}
                        aria-invalid={errors[key] ? true : undefined}
                        aria-describedby={errors[key] ? errorId : undefined}
                        className="num h-10 px-2.5 text-right"
                      />
                      <FieldError id={errorId}>{errors[key]}</FieldError>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {low.length > 0 && (
        <fieldset className="glass-inset min-w-0 rounded-[16px] p-4">
          <legend className="float-left w-full text-[14px] font-bold">{low.length === 1 ? "Is this price right?" : "Are these prices right?"}</legend>
          <p className="text-[13px] text-muted-foreground">Freight would cost almost nothing. If zeros are missing, type the full price in the table instead.</p>
          {low.map((rate) => (
            <CheckField
              key={rate.key}
              label={`Yes, ${rate.forwarder} asks ${formatCurrency(rate.ratePerM3)} per m³ for ${rate.category}`}
              checked={confirmed[rate.key] === rate.ratePerM3}
              onChecked={(isRight) => confirm(rate, isRight)}
            />
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <Button data-add type="button" variant="outline" size="sm" onClick={() => add("row")}>Add a forwarder</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => add("column")}>Add a category</Button>
      </div>
      <FormError>{error}</FormError>
      <div className="flex flex-wrap items-center gap-3">
        <SaveButton saving={saving}>Save prices</SaveButton>
        <span className="text-[13px] text-muted-foreground">Unpaid freight estimates follow, each at its own forwarder. Typed, disputed and paid bills stay.</span>
      </div>
    </form>
  )
}

export function FreightSettings({ plan }: { plan: RestockPlanData }) {
  return (
    <div className="grid min-w-0 gap-6">
      <UsualForwarderForm plan={plan} />
      <RateTableForm plan={plan} />
    </div>
  )
}
