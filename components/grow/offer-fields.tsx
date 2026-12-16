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
import { checkDraft, type Draft, type ExtraOption, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { fromJakartaInput, toJakartaInput } from "@/lib/grow/extras-form"
import { formatMoment } from "@/lib/grow/format"
import { formatCurrency } from "@/lib/utils"
import { GrowSection, Warning } from "./data-note"

export type Extra = Draft["extras"][number]
export const keyOf = ({ itemId, modelId }: Pick<Extra, "itemId" | "modelId">) => `${itemId}:${modelId}`
export const optionOf = (extra: Extra, catalog: ExtrasCatalog) => catalog.options.find((option) => keyOf(option) === keyOf(extra))

/** The state of an offer that is being made, from the first field to the approval. */
export function useOffer(first: () => Draft, catalog: ExtrasCatalog, open: OpenOffer[], now: string) {
  const router = useRouter()
  const [draft, setDraft] = useState(first)
  const [checkedAt, setCheckedAt] = useState(() => new Date(now))
  const [reviewing, setReviewing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, startSending] = useTransition()

  const change = (part: Partial<Draft>) => {
    setProblem(null)
    setDraft((current) => ({ ...current, ...part }))
  }
  const errors =
    draft.endAt === "" || draft.startAt === "" ? ["Pick the dates."] : checkDraft(draft, catalog, open, checkedAt)

  function review() {
    const at = new Date()
    setCheckedAt(at)
    setReviewing(checkDraft(draft, catalog, open, at).length === 0)
  }

  function approve() {
    startSending(async () => {
      const result = await approveExtras(draft).catch(() => null)
      if (result?.success) {
        toast.success(result.message)
        router.push("/grow?tab=offers")
        return
      }
      setReviewing(false)
      // Without an answer it may have been sent, so the ID stays and cannot be used twice.
      if (result) change({ id: crypto.randomUUID() })
      setProblem(result?.error ?? "No answer came back. Look in the list of offers before you try again.")
    })
  }

  return { draft, change, errors, problem, sending, reviewing, setReviewing, review, approve }
}
export type Offer = ReturnType<typeof useOffer>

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
      <ul className="grid gap-2 sm:grid-cols-2">
        {catalog.listings.map(({ itemId, label, price }) => {
          const other = open.find((row) => row.itemIds.includes(itemId) && Date.parse(row.endAt) > Date.parse(now))
          return (
            <li key={itemId}>
              <Label htmlFor={`main-${itemId}`} className="glass-inset flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] px-3.5 py-3 leading-snug">
                <Checkbox
                  id={`main-${itemId}`}
                  checked={draft.mainItemIds.includes(itemId)}
                  onCheckedChange={(checked) =>
                    change({
                      mainItemIds: checked === true ? [...draft.mainItemIds, itemId] : draft.mainItemIds.filter((id) => id !== itemId),
                    })
                  }
                />
                <span className="min-w-0 break-words">
                  {label}
                  {other && (
                    <span className="num mt-0.5 block text-[12.5px] font-normal text-muted-foreground">
                      In “{other.name}” until {formatMoment(other.endAt)}
                    </span>
                  )}
                </span>
                {price !== null && <span className="num ml-auto whitespace-nowrap text-muted-foreground">{formatCurrency(price)}</span>}
              </Label>
            </li>
          )
        })}
      </ul>
    </GrowSection>
  )
}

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

/** The name and the dates. `children` is the one field that differs per kind of offer. */
export function OfferDetails({ offer: { draft, change }, children }: { offer: Offer; children?: ReactNode }) {
  return (
    <GrowSection title="Details" note="Times are Jakarta time.">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor="offer-name">Offer name</Label>
          <Input id="offer-name" maxLength={25} value={draft.name} onChange={(event) => change({ name: event.target.value })} />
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
                change({ startAt: checked === true ? null : new Date(Date.now() + 2 * 3_600_000).toISOString() })
              }
            />
            As soon as Shopee allows, about an hour after you approve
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
export function OfferReview({ offer, children }: { offer: Offer; children: ReactNode }) {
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
        Review offer
      </Button>

      <Dialog open={reviewing} onOpenChange={(next) => !sending && setReviewing(next)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Put “{draft.name}” on Shopee?</DialogTitle>
            <DialogDescription>Buyers see it from the start time. You can stop it at any time, but not edit it.</DialogDescription>
          </DialogHeader>
          <div className="num space-y-3 text-[14.5px]">
            {children}
            <p>
              {draft.startAt ? formatMoment(draft.startAt) : "About an hour from now"} until {draft.endAt && formatMoment(draft.endAt)}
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
