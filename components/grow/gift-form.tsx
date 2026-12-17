"use client"

import { X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { resolveStart, smallestOrder, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { firstGift, type DraftStart } from "@/lib/grow/extras-form"
import { stackedLoss, type OpenVoucher } from "@/lib/grow/vouchers"
import { formatCurrency } from "@/lib/utils"
import { GrowSection } from "./data-note"
import {
  AddOption, keyOf, MainProducts, mainNames, OfferDetails, OfferReview, optionOf, RupiahField, StackedLosses, useOffer, WorstOrderNote,
} from "./offer-fields"

export function GiftForm({
  catalog, open, vouchers, start, now,
}: {
  catalog: ExtrasCatalog
  open: OpenOffer[]
  vouchers: OpenVoucher[]
  start: DraftStart | null
  now: string
}) {
  const offer = useOffer(() => firstGift(crypto.randomUUID(), start, catalog, new Date(now)), catalog, open, now)
  const { draft, change } = offer
  const gift = {
    name: draft.name,
    itemIds: draft.mainItemIds,
    minSpend: draft.minSpend ?? 0,
    giftCost: Math.max(0, ...draft.extras.map((extra) => optionOf(extra, catalog)?.cost ?? 0)),
    startAt: draft.startAt === null ? resolveStart(null, new Date(now)).toISOString() : draft.startAt,
    endAt: draft.endAt,
  }
  const check = (
    <>
      <WorstOrderNote order={smallestOrder(draft, catalog)} what="gift" />
      <StackedLosses
        losses={vouchers.flatMap((voucher) => {
          const loss = stackedLoss({ ...voucher, start: new Date(voucher.startAt), end: new Date(voucher.endAt) }, gift, catalog)
          return loss ? { name: voucher.name, ...loss } : []
        })}
      />
    </>
  )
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
          <div className="sm:max-w-[280px]">
            <RupiahField id="gift-spend" label="Lowest spend" value={draft.minSpend ?? 0} onChange={(minSpend) => change({ minSpend })} />
          </div>
          {check}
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
        {check}
      </OfferReview>
    </div>
  )
}
