"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { approveExtras } from "@/lib/actions/extras"
import { checkDraft, extraProfit, type Draft, type ExtraOption, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { firstDraft, fromJakartaInput, parseRupiah, toJakartaInput, type DraftStart } from "@/lib/grow/extras-form"
import { formatMoment } from "@/lib/grow/format"
import { formatCurrency } from "@/lib/utils"
import { GrowSection, Warning } from "./data-note"

type Extra = Draft["extras"][number]
const keyOf = ({ itemId, modelId }: Pick<Extra, "itemId" | "modelId">) => `${itemId}:${modelId}`

function ExtraRow({
  option, extra, feeRate, onPrice, onRemove,
}: {
  option: ExtraOption
  extra: Extra
  feeRate: number
  onPrice: (price: number) => void
  onRemove: () => void
}) {
  const [typing, setTyping] = useState(false)
  const { label, price: normalPrice, lowest, cost, counted } = option
  const id = `price-${keyOf(extra)}`
  const tooLow = lowest !== null && extra.price > 0 && extra.price < lowest
  const shown = extra.price === 0 ? "" : typing ? String(extra.price) : extra.price.toLocaleString("id-ID")
  return (
    <li className="grid grid-cols-[1fr_auto] items-start gap-3 py-4 first:pt-0 last:pb-0 sm:grid-cols-[1fr_190px_auto]">
      <div className="min-w-0">
        <h3 className="break-words font-body text-[14.5px] font-bold leading-snug">{label}</h3>
        <p className="num mt-0.5 text-[13px] text-muted-foreground">
          Sells for {formatCurrency(normalPrice)}
          {counted !== null && <>, {counted} in stock</>}
        </p>
      </div>
      <div className="order-last col-span-2 grid gap-1.5 sm:order-none sm:col-span-1">
        <Label htmlFor={id}>Price as an extra (Rp)</Label>
        <Input
          id={id}
          className="num"
          inputMode="numeric"
          autoComplete="off"
          value={shown}
          aria-invalid={tooLow}
          aria-describedby={`${id}-help`}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          onChange={(event) => onPrice(parseRupiah(event.target.value))}
        />
        <p id={`${id}-help`} className="num text-[13px] text-muted-foreground">
          {lowest === null || cost === null ? (
            "Product cost missing"
          ) : (
            <>
              Lowest safe price {formatCurrency(lowest)}
              {extra.price > 0 && extra.price < normalPrice && (
                <span className={tooLow ? "block font-semibold text-[#9b2f1f]" : "block font-semibold text-foreground"}>
                  Profit about {formatCurrency(extraProfit(extra.price, cost, feeRate))} each
                </span>
              )}
            </>
          )}
        </p>
      </div>
      <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`Remove ${label}`} className="sm:mt-5">
        <X className="size-4" aria-hidden />
      </Button>
    </li>
  )
}

function AddExtra({ options, onAdd }: { options: ExtraOption[]; onAdd: (option: ExtraOption) => void }) {
  const listings = [...new Set(options.map((option) => option.listing))]
  return (
    <Select
      value=""
      onValueChange={(key) => {
        const option = options.find((row) => keyOf(row) === key)
        if (option) onAdd(option)
      }}
    >
      <SelectTrigger aria-label="Add an extra" className="sm:w-[280px]">
        <SelectValue placeholder="Add an extra" />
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

export function ExtrasForm({
  catalog, open, feeRate, start, now,
}: {
  catalog: ExtrasCatalog
  open: OpenOffer[]
  feeRate: number
  start: DraftStart | null
  now: string
}) {
  const router = useRouter()
  const [draft, setDraft] = useState(() => firstDraft(crypto.randomUUID(), start, catalog, new Date(now)))
  const [checkedAt, setCheckedAt] = useState(() => new Date(now))
  const [reviewing, setReviewing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, startSending] = useTransition()

  const change = (part: Partial<Draft>) => {
    setProblem(null)
    setDraft((current) => ({ ...current, ...part }))
  }
  const optionOf = (extra: Extra) => catalog.options.find((option) => keyOf(option) === keyOf(extra))
  const picked = new Set(draft.extras.map(keyOf))
  const errors =
    draft.endAt === "" || draft.startAt === "" ? ["Pick the dates."] : checkDraft(draft, catalog, open, checkedAt)
  const mains = catalog.listings.filter((listing) => draft.mainItemIds.includes(listing.itemId)).map((listing) => listing.label)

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

  return (
    <div className="space-y-4">
      <GrowSection title="Main product" note="Buyers of any of these see the extra. All colours and packs count.">
        <ul className="grid gap-2 sm:grid-cols-2">
          {catalog.listings.map(({ itemId, label, price }) => (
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
                <span className="min-w-0 break-words">{label}</span>
                {price !== null && <span className="num ml-auto whitespace-nowrap text-muted-foreground">{formatCurrency(price)}</span>}
              </Label>
            </li>
          ))}
        </ul>
      </GrowSection>

      <GrowSection title="Extras" note="Each extra is one colour or pack, with its own price.">
        {draft.extras.length > 0 && (
          <ul className="mb-5 divide-y divide-primary/[0.08]">
            {draft.extras.map((extra) => {
              const option = optionOf(extra)
              if (!option) return null
              return (
                <ExtraRow
                  key={keyOf(extra)}
                  option={option}
                  extra={extra}
                  feeRate={feeRate}
                  onPrice={(price) => change({ extras: draft.extras.map((row) => (keyOf(row) === keyOf(extra) ? { ...row, price } : row)) })}
                  onRemove={() => change({ extras: draft.extras.filter((row) => keyOf(row) !== keyOf(extra)) })}
                />
              )
            })}
          </ul>
        )}
        <AddExtra
          options={catalog.options.filter((option) => !picked.has(keyOf(option)) && !draft.mainItemIds.includes(option.itemId))}
          onAdd={({ itemId, modelId }) => change({ extras: [...draft.extras, { itemId, modelId, price: 0 }] })}
        />
      </GrowSection>

      <GrowSection title="Details" note="Times are Jakarta time.">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="extras-name">Offer name</Label>
            <Input id="extras-name" maxLength={25} value={draft.name} onChange={(event) => change({ name: event.target.value })} />
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="extras-limit">Extras per order, at most</Label>
            <Input
              id="extras-limit"
              type="number"
              min={1}
              max={100}
              value={draft.perOrder || ""}
              onChange={(event) => change({ perOrder: Math.trunc(Number(event.target.value)) })}
            />
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="extras-start">Start</Label>
            <Input
              id="extras-start"
              type="datetime-local"
              disabled={draft.startAt === null}
              value={draft.startAt === null ? "" : toJakartaInput(draft.startAt)}
              onChange={(event) => change({ startAt: fromJakartaInput(event.target.value) })}
            />
            <Label htmlFor="extras-soon" className="flex min-h-8 cursor-pointer items-center gap-2 font-normal">
              <Checkbox
                id="extras-soon"
                checked={draft.startAt === null}
                onCheckedChange={(checked) =>
                  change({ startAt: checked === true ? null : new Date(Date.now() + 2 * 3_600_000).toISOString() })
                }
              />
              As soon as Shopee allows, about an hour after you approve
            </Label>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="extras-end">End</Label>
            <Input
              id="extras-end"
              type="datetime-local"
              value={toJakartaInput(draft.endAt)}
              onChange={(event) => change({ endAt: fromJakartaInput(event.target.value) })}
            />
          </div>
        </div>
      </GrowSection>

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
            <p>
              With <strong>{mains.join(" or ")}</strong>, buyers can add{" "}
              {draft.perOrder === 1 ? "1 of these" : `up to ${draft.perOrder} of these`}:
            </p>
            <ul className="space-y-2">
              {draft.extras.map((extra) => {
                const option = optionOf(extra)
                if (!option || option.cost === null) return null
                return (
                  <li key={keyOf(extra)}>
                    {option.label} for <strong>{formatCurrency(extra.price)}</strong> instead of {formatCurrency(option.price)}
                    <span className="block text-[13px] text-muted-foreground">
                      Profit about {formatCurrency(extraProfit(extra.price, option.cost, feeRate))} each
                    </span>
                  </li>
                )
              })}
            </ul>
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
    </div>
  )
}
