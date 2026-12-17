"use client"

import { useState } from "react"
import { X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { extraProfit, type ExtraOption, type ExtrasCatalog, type OpenOffer } from "@/lib/grow/extras"
import { firstDraft, parseRupiah, type DraftStart } from "@/lib/grow/extras-form"
import { stackedExtraLoss, type OpenVoucher } from "@/lib/grow/vouchers"
import { formatCurrency } from "@/lib/utils"
import { GrowSection } from "./data-note"
import {
  AddOption, keyOf, MainProducts, mainNames, OfferDetails, offerDates, OfferReview, optionOf, useOffer, VoucherLosses, type Extra,
} from "./offer-fields"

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

export function ExtrasForm({
  catalog, open, vouchers, start, now,
}: {
  catalog: ExtrasCatalog
  open: OpenOffer[]
  vouchers: OpenVoucher[]
  start: DraftStart | null
  now: string
}) {
  const offer = useOffer(() => firstDraft(crypto.randomUUID(), start, catalog, new Date(now)), catalog, open, now)
  const { draft, change } = offer
  const extras = {
    name: draft.name,
    mainItemIds: draft.mainItemIds,
    extras: draft.extras.flatMap((extra) => {
      const { label, cost } = optionOf(extra, catalog) ?? { label: "", cost: null }
      return cost === null ? [] : { itemId: extra.itemId, label, price: extra.price, cost }
    }),
    ...offerDates(draft, now),
  }
  const voucherLosses = <VoucherLosses vouchers={vouchers} lossWith={(voucher) => stackedExtraLoss(voucher, extras, catalog)} />
  return (
    <div className="space-y-4">
      <MainProducts offer={offer} catalog={catalog} open={open} now={now} note="Buyers of any of these see the extra. All colours and packs count." />

      <GrowSection title="Extras" note="Each extra is one colour or pack, with its own price.">
        {draft.extras.length > 0 && (
          <ul className="mb-5 divide-y divide-primary/[0.08]">
            {draft.extras.map((extra) => {
              const option = optionOf(extra, catalog)
              if (!option) return null
              return (
                <ExtraRow
                  key={keyOf(extra)}
                  option={option}
                  extra={extra}
                  feeRate={catalog.feeRate}
                  onPrice={(price) => change({ extras: draft.extras.map((row) => (keyOf(row) === keyOf(extra) ? { ...row, price } : row)) })}
                  onRemove={() => change({ extras: draft.extras.filter((row) => keyOf(row) !== keyOf(extra)) })}
                />
              )
            })}
          </ul>
        )}
        <AddOption
          label="Add an extra"
          offer={offer}
          catalog={catalog}
          onAdd={({ itemId, modelId }) => change({ extras: [...draft.extras, { itemId, modelId, price: 0 }] })}
        />
        <div className="mt-4 space-y-2 empty:hidden">{voucherLosses}</div>
      </GrowSection>

      <OfferDetails offer={offer}>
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
      </OfferDetails>

      <OfferReview offer={offer}>
        <p>
          With <strong>{mainNames(draft, catalog)}</strong>, buyers can add{" "}
          {draft.perOrder === 1 ? "1 of these" : `up to ${draft.perOrder} of these`}:
        </p>
        <ul className="space-y-2">
          {draft.extras.map((extra) => {
            const option = optionOf(extra, catalog)
            if (!option || option.cost === null) return null
            return (
              <li key={keyOf(extra)}>
                {option.label} for <strong>{formatCurrency(extra.price)}</strong> instead of {formatCurrency(option.price)}
                <span className="block text-[13px] text-muted-foreground">
                  Profit about {formatCurrency(extraProfit(extra.price, option.cost, catalog.feeRate))} each
                </span>
              </li>
            )
          })}
        </ul>
        {voucherLosses}
      </OfferReview>
    </div>
  )
}
