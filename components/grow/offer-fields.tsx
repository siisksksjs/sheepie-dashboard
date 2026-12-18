"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition, type ReactNode } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { approveExtras } from "@/lib/actions/extras"
import type { BasketResult, WorstOrder } from "@/lib/grow/baskets"
import { checkDraft, resolveStart, type Draft, type ExtraOption, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { fromJakartaInput, parseRupiah, parseWhole, toJakartaInput } from "@/lib/grow/extras-form"
import { formatMoment } from "@/lib/grow/format"
import type { OpenVoucher } from "@/lib/grow/vouchers"
import type { ServiceResult } from "@/lib/shopee/extras/service"
import type { OfferKind } from "@/lib/shopee/problems"
import { formatCurrency } from "@/lib/utils"
import { GrowSection, Warning } from "./data-note"

export type Extra = Draft["extras"][number]
export const keyOf = ({ itemId, modelId }: Pick<Extra, "itemId" | "modelId">) => `${itemId}:${modelId}`
export const optionOf = (extra: Extra, catalog: ExtrasCatalog) => catalog.options.find((option) => keyOf(option) === keyOf(extra))

/** The state of an offer, voucher or bundle that is being made, from the first field to the approval. */
export function useDraft<D extends { id: string }>(
  first: () => D,
  check: (draft: D, at: Date) => string[],
  send: (draft: D) => Promise<ServiceResult>,
  now: string
) {
  const router = useRouter()
  const [draft, setDraft] = useState(first)
  const [checkedAt, setCheckedAt] = useState(() => new Date(now))
  const [reviewing, setReviewing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, startSending] = useTransition()

  const change = (part: Partial<D>) => {
    setProblem(null)
    setDraft((current) => ({ ...current, ...part }))
  }

  function review() {
    const at = new Date()
    setCheckedAt(at)
    setReviewing(check(draft, at).length === 0)
  }

  function approve() {
    startSending(async () => {
      const result = await send(draft).catch(() => null)
      if (result?.success) {
        toast.success(result.message)
        router.push("/grow?tab=offers")
        return
      }
      setReviewing(false)
      // It may be on Shopee unless the answer says otherwise. Then the ID stays, so it cannot be sent twice.
      if (result?.canResend) setDraft((current) => ({ ...current, id: crypto.randomUUID() }))
      setProblem(result?.error ?? "No answer came back. Look in the list of offers before you try again.")
    })
  }

  return { draft, change, errors: check(draft, checkedAt), problem, sending, reviewing, setReviewing, review, approve }
}

export const useOffer = (first: () => Draft, catalog: ExtrasCatalog, open: OpenOffer[], now: string) =>
  useDraft(first, (draft, at) => checkDraft(draft, catalog, open, at), approveExtras, now)
export type Offer = ReturnType<typeof useOffer>

/** Every product on sale, to tick. `noteFor` says what is special about one. */
export function ProductChecks({
  catalog, picked, onChange, noteFor,
}: {
  catalog: ExtrasCatalog
  picked: number[]
  onChange: (itemIds: number[]) => void
  noteFor?: (itemId: number) => string | null
}) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {catalog.listings.map(({ itemId, label, price }) => {
        const note = noteFor?.(itemId)
        return (
          <li key={itemId}>
            <Label htmlFor={`product-${itemId}`} className="glass-inset flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] px-3.5 py-3 leading-snug">
              <Checkbox
                id={`product-${itemId}`}
                checked={picked.includes(itemId)}
                onCheckedChange={(checked) => onChange(checked === true ? [...picked, itemId] : picked.filter((id) => id !== itemId))}
              />
              <span className="min-w-0 break-words">
                {label}
                {note && <span className="num mt-0.5 block text-[12.5px] font-normal text-muted-foreground">{note}</span>}
              </span>
              {price !== null && <span className="num ml-auto whitespace-nowrap text-muted-foreground">{formatCurrency(price)}</span>}
            </Label>
          </li>
        )
      })}
    </ul>
  )
}

/** Says which add-on, gift or bundle deal a product is in already. */
export const busyNote = (open: OpenOffer[], now: string) => (itemId: number) => {
  const other = open.find((row) => row.itemIds.includes(itemId) && Date.parse(row.endAt) > Date.parse(now))
  return other ? `In “${other.name}” until ${formatMoment(other.endAt)}` : null
}

export function MainProducts({
  offer: { draft, change }, catalog, open, now, note,
}: {
  offer: Offer
  catalog: ExtrasCatalog
  open: OpenOffer[]
  now: string
  note: string
}) {
  return (
    <GrowSection title="Main product" note={note}>
      <ProductChecks
        catalog={catalog}
        picked={draft.mainItemIds}
        onChange={(mainItemIds) => change({ mainItemIds })}
        noteFor={busyNote(open, now)}
      />
    </GrowSection>
  )
}

/** An amount in rupiah. 0 is shown as empty. */
export function RupiahField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (value: number) => void }) {
  const [typing, setTyping] = useState(false)
  const shown = value === 0 ? "" : typing ? String(value) : value.toLocaleString("id-ID")
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label} (Rp)</Label>
      <Input
        id={id}
        className="num"
        inputMode="numeric"
        autoComplete="off"
        value={shown}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChange={(event) => onChange(parseRupiah(event.target.value))}
      />
    </div>
  )
}

/** What the worst order with a gift, voucher or bundle leaves. A loss is an error, shown above the review button. */
export function WorstOrderNote({ order, what }: { order: WorstOrder | null; what: "gift" | "voucher" | "bundle" }) {
  if (!order || order.left < 0) return null
  const { basket, left, withAd } = order
  return (
    <div className="num space-y-2 text-[14px]">
      <p>
        At today’s prices, an order with the {what} leaves at least about <strong>{formatCurrency(left)}</strong>, for {basket}.
      </p>
      {withAd &&
        (withAd.left < 0 ? (
          <Warning>
            When an ad brought the order, {withAd.basket} loses about {formatCurrency(-withAd.left)}.
          </Warning>
        ) : (
          <p>
            When an ad brought the order, at least about <strong>{formatCurrency(withAd.left)}</strong>
            {withAd.basket !== basket && <> ({withAd.basket})</>}.
          </p>
        ))}
    </div>
  )
}

/** Other offers that lose money when one order has both. */
export function StackedLosses({ losses }: { losses: { name: string; basket: string; left: number }[] }) {
  return losses.map(({ name, basket, left }) => (
    <Warning key={name}>
      A buyer can also get “{name}” in the same order. With both, {basket} loses about {formatCurrency(-left)}.
    </Warning>
  ))
}

/** Warns about an option that is sold out now and would lose money once it is back. */
export function RestockNote({ loss, what }: { loss: BasketResult | null; what: OfferKind }) {
  if (!loss) return null
  return (
    <Warning>
      Something here is sold out now. If you add stock while the {what} runs, {loss.basket} loses about {formatCurrency(-loss.left)}.
    </Warning>
  )
}

/** A whole number. 0 is shown as empty; what is not a whole number stays as typed and counts as NaN, so the checks refuse it. */
export function NumberField({
  id, label, value, onChange, children,
}: {
  id: string
  label: string
  value: number
  onChange: (value: number) => void
  children?: ReactNode
}) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="num"
        inputMode="numeric"
        autoComplete="off"
        value={typed ?? (value || "")}
        onChange={(event) => {
          const next = parseWhole(event.target.value)
          setTyped(Number.isNaN(next) ? event.target.value : null)
          onChange(next)
        }}
      />
      {children && <p className="text-[13px] text-muted-foreground">{children}</p>}
    </div>
  )
}

type RunningVoucher = OpenVoucher & { start: Date; end: Date }

/** The open vouchers that lose money together with the offer being made. */
export function VoucherLosses({ vouchers, lossWith }: { vouchers: OpenVoucher[]; lossWith: (voucher: RunningVoucher) => BasketResult | null }) {
  const losses = vouchers.flatMap((voucher) => {
    const loss = lossWith({ ...voucher, start: new Date(voucher.startAt), end: new Date(voucher.endAt) })
    return loss ? { name: voucher.name, ...loss } : []
  })
  return <StackedLosses losses={losses} />
}

/** The dates of an offer being made. One that is not picked yet stays empty. */
export const offerDates = ({ startAt, endAt }: Draft, now: string) => ({
  startAt: startAt === null ? resolveStart(null, new Date(now)).toISOString() : startAt,
  endAt,
})

/** Adds one colour or pack to the offer. */
export function AddOption({
  label, offer: { draft }, catalog, onAdd,
}: {
  label: string
  offer: Offer
  catalog: ExtrasCatalog
  onAdd: (option: ExtraOption) => void
}) {
  const picked = new Set(draft.extras.map(keyOf))
  const options = catalog.options.filter((option) => !picked.has(keyOf(option)) && !draft.mainItemIds.includes(option.itemId))
  const listings = [...new Set(options.map((option) => option.listing))]
  return (
    <Select
      value=""
      onValueChange={(key) => {
        const option = options.find((row) => keyOf(row) === key)
        if (option) onAdd(option)
      }}
    >
      <SelectTrigger aria-label={label} className="sm:w-[280px]">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100vw-2rem)]">
        {listings.map((listing) => (
          <SelectGroup key={listing}>
            <SelectLabel className="pl-2">{listing}</SelectLabel>
            {options
              .filter((option) => option.listing === listing)
              .map((option) => (
                <SelectItem key={keyOf(option)} value={keyOf(option)} disabled={option.lowest === null}>
                  {option.label}, {formatCurrency(option.price)}
                  {option.lowest === null && " (cost missing)"}
                </SelectItem>
              ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

type Timed = Pick<Draft, "name" | "startAt" | "endAt">
/** How soon Shopee lets it start. */
export type Soonest = { label: string; inDialog: string; hours: number }
const SOONEST_OFFER: Soonest = {
  label: "As soon as Shopee allows, about an hour after you approve",
  inDialog: "About an hour from now",
  hours: 2,
}

/** The name and the dates. `children` is the one field that differs per kind of offer. */
export function OfferDetails({
  offer: { draft, change }, name = "Offer name", nameMax = 25, soonest = SOONEST_OFFER, children,
}: {
  offer: { draft: Timed; change: (part: Partial<Timed>) => void }
  name?: string
  nameMax?: number
  soonest?: Soonest
  children?: ReactNode
}) {
  return (
    <GrowSection title="Details" note="Times are Jakarta time.">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor="offer-name">{name}</Label>
          <Input id="offer-name" maxLength={nameMax} value={draft.name} onChange={(event) => change({ name: event.target.value })} />
        </div>
        {children ?? <div className="hidden sm:block" />}
        <div className="grid content-start gap-2">
          <Label htmlFor="offer-start">Start</Label>
          <Input
            id="offer-start"
            type="datetime-local"
            disabled={draft.startAt === null}
            value={draft.startAt === null ? "" : toJakartaInput(draft.startAt)}
            onChange={(event) => change({ startAt: fromJakartaInput(event.target.value) })}
          />
          <Label htmlFor="offer-soon" className="flex min-h-8 cursor-pointer items-center gap-2 font-normal">
            <Checkbox
              id="offer-soon"
              checked={draft.startAt === null}
              onCheckedChange={(checked) =>
                change({ startAt: checked === true ? null : new Date(Date.now() + soonest.hours * 3_600_000).toISOString() })
              }
            />
            {soonest.label}
          </Label>
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor="offer-end">End</Label>
          <Input
            id="offer-end"
            type="datetime-local"
            value={toJakartaInput(draft.endAt)}
            onChange={(event) => change({ endAt: fromJakartaInput(event.target.value) })}
          />
        </div>
      </div>
    </GrowSection>
  )
}

/** What is still wrong, the way to the review, and the approval. `children` says what buyers get. */
export function OfferReview({
  offer, what = "offer", soonest = SOONEST_OFFER, children,
}: {
  offer: Omit<Offer, "draft" | "change"> & { draft: Timed }
  what?: OfferKind
  soonest?: Soonest
  children: ReactNode
}) {
  const { draft, errors, problem, sending, reviewing, setReviewing, review, approve } = offer
  return (
    <>
      <div className="space-y-3" aria-live="polite">
        {problem && <Warning>{problem}</Warning>}
        {errors.length > 0 && (
          <div className="glass rounded-[18px] p-4 text-[14px]">
            <p className="font-semibold">Before you can review it</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <Button size="lg" className="w-full sm:w-auto" onClick={review} disabled={errors.length > 0 || sending}>
        Review {what}
      </Button>

      <Dialog open={reviewing} onOpenChange={(next) => !sending && setReviewing(next)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Put “{draft.name}” on Shopee?</DialogTitle>
            <DialogDescription>It works from the start time. You can stop it at any time, but not edit it.</DialogDescription>
          </DialogHeader>
          <div className="num space-y-3 text-[14.5px]">
            {children}
            <p>
              {draft.startAt ? formatMoment(draft.startAt) : soonest.inDialog} until {draft.endAt && formatMoment(draft.endAt)}
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReviewing(false)} disabled={sending}>
              Back
            </Button>
            <Button onClick={approve} disabled={sending}>
              {sending ? "Sending to Shopee…" : "Approve and send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export const mainNames = (draft: Draft, catalog: ExtrasCatalog) =>
  catalog.listings.filter((listing) => draft.mainItemIds.includes(listing.itemId)).map((listing) => listing.label).join(" or ")
