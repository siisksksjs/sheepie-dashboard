"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { approveVoucherDraft } from "@/lib/actions/vouchers"
import type { ExtrasCatalog } from "@/lib/grow/extras"
import { parseRupiah } from "@/lib/grow/extras-form"
import {
  checkVoucher, countReach, discountText, restockLoss, stackedExtraLoss, stackedLoss, voucherOrder, voucherStart, type Shown, type VoucherDraft,
} from "@/lib/grow/vouchers"
import { firstVoucher, type VoucherStart } from "@/lib/grow/vouchers-form"
import type { Vouchers } from "@/lib/grow/vouchers-query"
import { formatCurrency } from "@/lib/utils"
import { GrowSection, Warning } from "./data-note"
import {
  OfferDetails, OfferReview, ProductChecks, RupiahField, StackedLosses, useDraft, WorstOrderNote, type Soonest,
} from "./offer-fields"

const SOONEST: Soonest = { label: "About 10 minutes after you approve", inDialog: "About 10 minutes from now", hours: 1 }
const SHOWN_TEXT: Record<Shown, { option: string; note: string; review: string }> = {
  everyone: {
    option: "Everyone",
    note: "Shopee shows it on your shop and product pages.",
    review: "Everyone can see it.",
  },
  code: {
    option: "Only buyers with the code",
    note: "It stays hidden. Share the code yourself, for example in a chat or on a card in the parcel.",
    review: "It stays hidden. Only buyers with the code can use it.",
  },
  live: {
    option: "Only during your live",
    note: "Show it yourself in Shopee Live. Shopee may give it another code.",
    review: "Buyers only see it when you show it in a live.",
  },
}

type Plans = Pick<Vouchers, "gifts" | "extras" | "soldOut" | "recent" | "skus">

/** What the voucher does to the profit, and who gets it without buying more. */
function VoucherCheck({
  draft, catalog, gifts, extras, soldOut, recent, skus, now,
}: { draft: VoucherDraft; catalog: ExtrasCatalog; now: string } & Plans) {
  const { wholeShop, itemIds, minSpend, amount, quantity } = draft
  const order = voucherOrder(draft, catalog)
  if (!order || amount === 0 || order.left < 0) return null
  const { orders, reached } = countReach(recent, wholeShop ? null : new Set(itemIds.flatMap((itemId) => skus[itemId] ?? [])), minSpend)
  const running = { ...draft, start: voucherStart(draft.startAt, new Date(now)), end: new Date(draft.endAt) }
  const losses = [
    ...gifts.map((gift) => ({ name: gift.name, loss: stackedLoss(running, gift, catalog) })),
    ...extras.map((offer) => ({ name: offer.name, loss: stackedExtraLoss(running, offer, catalog) })),
  ].flatMap(({ name, loss }) => (loss ? { name, ...loss } : []))
  const restock = restockLoss(draft, soldOut, catalog)
  return (
    <div className="num space-y-2 text-[14px]">
      <WorstOrderNote order={order} what="voucher" />
      {orders > 0 && (
        <p>
          In the last 90 days, <strong>{reached} of {orders}</strong> orders with these products already spent this much. Buyers like
          that get the discount too.
        </p>
      )}
      {quantity > 0 && (
        <p>
          If all {quantity.toLocaleString("id-ID")} are used, the discounts come to at most <strong>{formatCurrency(quantity * amount)}</strong>.
        </p>
      )}
      <StackedLosses losses={losses} />
      {restock && (
        <Warning>
          Something here is sold out now. If you add stock while the voucher runs, {restock.basket} loses about{" "}
          {formatCurrency(-restock.left)}.
        </Warning>
      )}
    </div>
  )
}

export function VoucherForm({
  catalog, start, usedCodes, now, ...plans
}: {
  catalog: ExtrasCatalog
  start: VoucherStart | null
  usedCodes: string[]
  now: string
} & Plans) {
  const offer = useDraft(
    () => firstVoucher(crypto.randomUUID(), start, catalog, usedCodes, new Date(now)),
    (draft, at) => checkVoucher(draft, catalog, at),
    approveVoucherDraft,
    now
  )
  const { draft, change } = offer
  const isPercent = draft.percent !== null
  const check = <VoucherCheck draft={draft} catalog={catalog} now={now} {...plans} />
  const names = catalog.listings.filter((listing) => draft.itemIds.includes(listing.itemId)).map((listing) => listing.label)
  return (
    <div className="space-y-4">
      <GrowSection title="Products" note="The lowest spend counts these together. All colours and packs count.">
        <div className="space-y-3">
          <Label htmlFor="whole-shop" className="flex min-h-8 w-fit cursor-pointer items-center gap-2">
            <Checkbox id="whole-shop" checked={draft.wholeShop} onCheckedChange={(checked) => change({ wholeShop: checked === true })} />
            Everything in the shop
          </Label>
          {!draft.wholeShop && <ProductChecks catalog={catalog} picked={draft.itemIds} onChange={(itemIds) => change({ itemIds })} />}
        </div>
      </GrowSection>

      <GrowSection title="Discount" note="An order can have one voucher from your shop. A gift or checkout extra can come on top.">
        <div className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="grid content-start gap-2">
              <Label htmlFor="discount-kind">Kind</Label>
              <Select
                value={isPercent ? "percent" : "amount"}
                onValueChange={(kind) => {
                  // A fixed amount is no sensible maximum, and the other way round.
                  if ((kind === "percent") !== isPercent) change({ percent: kind === "percent" ? 5 : null, amount: 0 })
                }}
              >
                <SelectTrigger id="discount-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="amount">Amount off</SelectItem>
                  <SelectItem value="percent">Percentage off</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {isPercent && (
              <div className="grid content-start gap-2">
                <Label htmlFor="discount-percent">Percentage</Label>
                <Input
                  id="discount-percent"
                  className="num"
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft.percent || ""}
                  onChange={(event) => change({ percent: parseRupiah(event.target.value) })}
                />
              </div>
            )}
            <RupiahField
              id="discount-amount"
              label={isPercent ? "Most it takes off" : "Discount"}
              value={draft.amount}
              onChange={(amount) => change({ amount })}
            />
            <RupiahField id="voucher-spend" label="Lowest spend" value={draft.minSpend} onChange={(minSpend) => change({ minSpend })} />
          </div>
          {check}
        </div>
      </GrowSection>

      <GrowSection title="Who can use it">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="grid content-start gap-2 sm:col-span-2">
            <Label htmlFor="voucher-shown">Who sees it</Label>
            <Select value={draft.shown} onValueChange={(shown) => change({ shown: shown as Shown })}>
              <SelectTrigger id="voucher-shown" className="sm:max-w-[320px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SHOWN_TEXT) as Shown[]).map((shown) => (
                  <SelectItem key={shown} value={shown}>
                    {SHOWN_TEXT[shown].option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[13px] text-muted-foreground">{SHOWN_TEXT[draft.shown].note}</p>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="voucher-code">Code</Label>
            <Input
              id="voucher-code"
              className="num uppercase"
              maxLength={5}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={draft.code}
              onChange={(event) => change({ code: event.target.value.toUpperCase() })}
            />
            <p className="text-[13px] text-muted-foreground">Shopee puts your shop’s letters in front. The full code is in the list once it is sent.</p>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="voucher-uses">How many times it can be used</Label>
            <Input
              id="voucher-uses"
              className="num"
              inputMode="numeric"
              autoComplete="off"
              value={draft.quantity || ""}
              onChange={(event) => change({ quantity: parseRupiah(event.target.value) })}
            />
            <p className="text-[13px] text-muted-foreground">By all buyers together.</p>
          </div>
        </div>
      </GrowSection>

      <OfferDetails offer={offer} name="Voucher name" nameMax={40} soonest={SOONEST} />

      <OfferReview offer={offer} what="voucher" soonest={SOONEST}>
        <p>
          <strong>{discountText(draft)}</strong> for buyers who spend at least <strong>{formatCurrency(draft.minSpend)}</strong> on{" "}
          <strong>{draft.wholeShop ? "anything in the shop" : names.join(" or ")}</strong>.
        </p>
        <p>
          {SHOWN_TEXT[draft.shown].review} The code ends in <strong>{draft.code}</strong>.
        </p>
        {check}
      </OfferReview>
    </div>
  )
}
