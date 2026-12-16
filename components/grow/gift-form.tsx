"use client"

import { useState } from "react"
import { X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { smallestOrder, unitsNeeded, type Draft, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { firstGift, parseRupiah, type DraftStart } from "@/lib/grow/extras-form"
import { formatCurrency } from "@/lib/utils"
import { GrowSection, Warning } from "./data-note"
import { AddOption, keyOf, MainProducts, mainNames, OfferDetails, OfferReview, optionOf, useOffer } from "./offer-fields"

/** What the lowest spend means for buyers and for the profit. */
function SpendCheck({ draft, catalog }: { draft: Draft; catalog: ExtrasCatalog }) {
  const { minSpend, mainItemIds, extras } = draft
  if (!minSpend) return null
  const mains = catalog.listings.filter((listing) => mainItemIds.includes(listing.itemId) && listing.price !== null)
  const order = smallestOrder(draft, catalog)
  return (
    <div className="num space-y-2 text-[14px]">
      {mains.map(({ itemId, label, price }) => {
        const units = unitsNeeded(minSpend, price!)
        return (
          <p key={itemId}>
            {label}: {units === 1 ? "1 is enough" : `buyers need at least ${units}`}.
          </p>
        )
      })}
      {order && order.left >= 0 && (
        <p>
          The smallest order, {order.units} x {order.label}, leaves about <strong>{formatCurrency(order.left)}</strong> after the gift
          {order.afterAds !== null && order.afterAds >= 0 && <>, or {formatCurrency(order.afterAds)} when an ad brought it</>}.
        </p>
      )}
      {order && order.left >= 0 && order.afterAds !== null && order.afterAds < 0 && (
        <Warning>An order like that loses about {formatCurrency(-order.afterAds)} when an ad brought it.</Warning>
      )}
      {!order && mains.length > 0 && extras.length > 0 && <p>The profit is unknown, because a product cost is missing.</p>}
    </div>
  )
}

function SpendField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [typing, setTyping] = useState(false)
  const shown = value === 0 ? "" : typing ? String(value) : value.toLocaleString("id-ID")
  return (
    <div className="grid gap-2 sm:max-w-[280px]">
      <Label htmlFor="gift-spend">Lowest spend (Rp)</Label>
      <Input
        id="gift-spend"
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

export function GiftForm({
  catalog, open, start, now,
}: {
  catalog: ExtrasCatalog
  open: OpenOffer[]
  start: DraftStart | null
  now: string
}) {
  const offer = useOffer(() => firstGift(crypto.randomUUID(), start, catalog, new Date(now)), catalog, open, now)
  const { draft, change } = offer
  return (
    <div className="space-y-4">
      <MainProducts offer={offer} catalog={catalog} open={open} now={now} note="Buyers of any of these can get the gift. All colours and packs count." />

      <GrowSection title="Gift" note="One per order. With more than one in the list, the buyer picks.">
        {draft.extras.length > 0 && (
          <ul className="mb-5 divide-y divide-primary/[0.08]">
            {draft.extras.map((extra) => {
              const option = optionOf(extra, catalog)
              if (!option) return null
              return (
                <li key={keyOf(extra)} className="flex items-start justify-between gap-3 py-4 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <h3 className="break-words font-body text-[14.5px] font-bold leading-snug">{option.label}</h3>
                    <p className="num mt-0.5 text-[13px] text-muted-foreground">
                      {option.cost === null ? "Product cost missing" : `Costs you ${formatCurrency(option.cost)}`}, sells for{" "}
                      {formatCurrency(option.price)}
                      {option.counted !== null && <>, {option.counted} in stock</>}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => change({ extras: draft.extras.filter((row) => keyOf(row) !== keyOf(extra)) })}
                    aria-label={`Remove ${option.label}`}
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        <AddOption
          label="Add a gift"
          offer={offer}
          catalog={catalog}
          onAdd={({ itemId, modelId }) => change({ extras: [...draft.extras, { itemId, modelId, price: 0 }] })}
        />
      </GrowSection>

      <GrowSection title="Lowest spend" note="What a buyer must spend on the main products to get the gift.">
        <div className="space-y-4">
          <SpendField value={draft.minSpend ?? 0} onChange={(minSpend) => change({ minSpend })} />
          <SpendCheck draft={draft} catalog={catalog} />
        </div>
      </GrowSection>

      <OfferDetails offer={offer} />

      <OfferReview offer={offer}>
        <p>
          Buyers who spend at least <strong>{formatCurrency(draft.minSpend ?? 0)}</strong> on{" "}
          <strong>{mainNames(draft, catalog)}</strong> get {draft.extras.length === 1 ? "this" : "one of these"} for free:
        </p>
        <ul className="space-y-2">
          {draft.extras.map((extra) => {
            const option = optionOf(extra, catalog)
            if (!option || option.cost === null) return null
            return (
              <li key={keyOf(extra)}>
                {option.label}
                <span className="block text-[13px] text-muted-foreground">Costs you {formatCurrency(option.cost)} each</span>
              </li>
            )
          })}
        </ul>
        <SpendCheck draft={draft} catalog={catalog} />
      </OfferReview>
    </div>
  )
}
