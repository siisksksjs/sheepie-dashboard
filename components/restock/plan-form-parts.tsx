"use client"

import { useEffect, useId, useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { sameName } from "@/lib/restock/freight-rates"
import { rupiahText } from "@/lib/restock/plan-text"
import { formatCurrency } from "@/lib/utils"
import { useWork } from "./row-work"

type SaveResult = { success: boolean; error?: string }

/** Runs a save once at a time and keeps its error for the place it was pressed. */
export function useSave() {
  const [saving, startSaving] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const isShown = useRef(false)
  useWork({ error: error !== null, saving })
  useEffect(() => {
    isShown.current = true
    return () => { isShown.current = false }
  }, [])

  /** Without a message, `onSaved` has to say that it worked. */
  function save(run: () => Promise<SaveResult>, message: string | null, onSaved?: () => void) {
    setError(null)
    startSaving(async () => {
      const result = await run().catch(() => null)
      if (!result?.success) {
        const problem = result?.error ?? "No answer came back. Refresh the page to see if it was saved."
        // Its form was closed meanwhile, so there is no other place to say it.
        if (!isShown.current) toast.error("The change you closed was not saved", { description: problem, duration: Infinity, closeButton: true })
        setError(problem)
        return
      }
      if (message) toast.success(message)
      onSaved?.()
    })
  }

  return { saving, error, save }
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {children}
    </p>
  )
}

/** After a failed check: the first field with an error, once it is on the page. */
export function focusFirstError(form: HTMLElement) {
  requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid='true']")?.focus())
}

export const FieldError = ({ id, children }: { id?: string; children: ReactNode }) =>
  children ? <p id={id} className="text-[13px] font-semibold text-destructive">{children}</p> : null

export function Field({ label, help, error, ...input }: { label: string; help?: ReactNode; error?: string } & ComponentProps<typeof Input>) {
  const id = useId()
  const describedBy = [error && `${id}-error`, help && `${id}-help`].filter(Boolean).join(" ") || undefined
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      <FieldError id={`${id}-error`}>{error}</FieldError>
      {help && <p id={`${id}-help`} className="text-[13px] text-muted-foreground">{help}</p>}
    </div>
  )
}

type AmountFieldProps = { label: string; value: string; onValue: (value: string) => void; help?: ReactNode; error?: string; required?: boolean }

/** Spells the amount out below the field: a missing zero is easy to overlook. `negative`: it may be below zero. */
export function RupiahField({ label, value, onValue, help, error, required, negative }: AmountFieldProps & { negative?: boolean }) {
  const digits = rupiahText(value)
  const readBack = (negative ? /^-?\d{4,}$/ : /^\d{4,}$/).test(digits) ? formatCurrency(Number(digits)) : null
  return (
    <Field
      label={`${label} (Rp)`}
      // A phone's number keys have no minus.
      inputMode={negative ? "text" : "numeric"}
      className="num"
      value={value}
      onChange={(event) => onValue(event.target.value)}
      required={required}
      error={error}
      help={(readBack || help) && <>{readBack && <strong className="num block">{readBack}</strong>}{help}</>}
    />
  )
}

export function NumberField({ label, value, onValue, help, error, required = true, decimal }: AmountFieldProps & { decimal?: boolean }) {
  return (
    <Field
      label={label}
      inputMode={decimal ? "decimal" : "numeric"}
      className="num"
      value={value}
      onChange={(event) => onValue(event.target.value)}
      help={help}
      error={error}
      required={required}
    />
  )
}

const NONE = "none"
const NEW = "new"
const NAMED = "name:"

/** One of the categories there are, a new one, or none. */
export function CategoryField({ label, value, onValue, categories, help, error }: {
  label: string; value: string; onValue: (value: string) => void; categories: string[]; help?: ReactNode; error?: string
}) {
  const id = useId()
  const [isNew, setIsNew] = useState(value !== "" && !categories.includes(value))
  const chosen = isNew ? NEW : value === "" ? NONE : `${NAMED}${value}`
  const known = isNew && value.trim() !== "" ? categories.find((name) => name === sameName(value, categories)) : undefined

  function choose(next: string) {
    setIsNew(next === NEW)
    onValue(next.startsWith(NAMED) ? next.slice(NAMED.length) : "")
  }

  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={chosen} onValueChange={choose}>
        <SelectTrigger
          id={id}
          aria-invalid={error && !isNew ? true : undefined}
          aria-describedby={[error && !isNew && `${id}-error`, help && `${id}-help`].filter(Boolean).join(" ") || undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Not chosen</SelectItem>
          {categories.map((name) => <SelectItem key={name} value={`${NAMED}${name}`}>{name}</SelectItem>)}
          <SelectItem value={NEW}>A new category…</SelectItem>
        </SelectContent>
      </Select>
      {isNew ? (
        <Field
          label={`${label}: new name`}
          value={value}
          onChange={(event) => onValue(event.target.value)}
          error={error}
          help={known ? `${known} is already a category, so that one is used.` : "Add its price per m³ under Freight."}
        />
      ) : (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      )}
      {help && <p id={`${id}-help`} className="text-[13px] text-muted-foreground">{help}</p>}
    </div>
  )
}

export function CheckField({ label, about, checked, onChecked, disabled, describedBy, invalid }: {
  /** Tells apart boxes that read the same. */
  label: string; about?: string; checked: boolean; onChecked: (checked: boolean) => void; disabled?: boolean; describedBy?: string; invalid?: boolean
}) {
  const id = useId()
  return (
    <div className="flex items-center gap-2.5">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChecked(next === true)} disabled={disabled} aria-describedby={describedBy} aria-invalid={invalid || undefined} />
      <Label htmlFor={id} className="py-1.5">
        {label}
        {about && <span className="sr-only">, {about}</span>}
      </Label>
    </div>
  )
}

export function SaveButton({ saving, children }: { saving: boolean; children: ReactNode }) {
  return <Button type="submit" size="sm" disabled={saving}>{saving ? "Saving…" : children}</Button>
}

/** Asks once more before it deletes. */
export function DeleteButton({ what, saving, onDelete }: { what: string; saving: boolean; onDelete: () => void }) {
  const [asking, setAsking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  function keep() {
    setAsking(false)
    button.current?.focus()
  }

  return (
    <>
      <Button ref={button} type="button" variant="outline" size="sm" aria-expanded={asking} onClick={() => setAsking(!asking)} disabled={saving}>
        Delete
      </Button>
      {asking && (
        <div className="grid w-full gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-3">
          <p className="text-sm text-destructive">Delete this {what}? This cannot be undone.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" size="sm" onClick={onDelete} disabled={saving}>
              {saving ? "Deleting…" : "Yes, delete it"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={keep} disabled={saving}>Keep it</Button>
          </div>
        </div>
      )}
    </>
  )
}

/** A line whose button opens a form below it. `about` tells apart buttons that read the same. */
export function Opens({ button, about, variant = "outline", initiallyOpen = false, children, form }: {
  button: string; about?: string; variant?: "outline" | "secondary"; initiallyOpen?: boolean; children?: ReactNode; form: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const id = useId()

  /** The form takes the keyboard focus with it, so hand it back. */
  function close() {
    setOpen(false)
    document.getElementById(id)?.focus()
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {children}
        <Button id={id} type="button" variant={open ? "outline" : variant} size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {/* What was typed goes with the form. */}
          {open ? "Cancel" : button}
          {about && <span className="sr-only"> {about}</span>}
        </Button>
      </div>
      {open && <div className="mt-3">{form(close)}</div>}
    </>
  )
}
