"use client"

import { Plus, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { approveBundleDraft } from "@/lib/actions/bundle-deals"
import { bundleOrder, bundleRestockLoss, cheaperPacks, checkBundle, countPieces, MAX_TIERS, tiersText, type BundleDraft } from "@/lib/grow/bundles"
import { addTier, firstBundle, type BundleStart } from "@/lib/grow/bundles-form"
import type { ExtrasCatalog, OpenOffer } from "@/lib/grow/extras"
import { quickStart } from "@/lib/grow/quick-dates"
import { stackedBundleLoss, type Tier } from "@/lib/grow/vouchers"
import type { Vouchers } from "@/lib/grow/vouchers-query"
import { formatCurrency } from "@/lib/utils"
import { GrowSection } from "./data-note"
import {
  busyNote, NumberField, OfferDetails, OfferReview, ProductChecks, RestockNote, useDraft, VoucherLosses, WorstOrderNote, type Soonest,
} from "./offer-fields"

const SOONEST: Soonest = { label: "About 10 minutes after you approve", inDialog: "About 10 minutes from now", hours: 1 }

type Plans = Pick<Vouchers, "soldOut" | "recent" | "skus"> & { vouchers: Vouchers["open"] }

/** What the bundle does to the profit, and who gets it without buying more. */
function BundleCheck({
  draft, catalog, vouchers, soldOut, recent, skus, now,
}: { draft: BundleDraft; catalog: ExtrasCatalog; now: string } & Plans) {
  const order = bundleOrder(draft, catalog)
  if (!order || order.left < 0) return null
  const { pieces } = draft.tiers[0]
  const { orders, reached } = countPieces(recent, new Set(draft.itemIds.flatMap((itemId) => skus[itemId] ?? [])), pieces)
  const running = { ...draft, startAt: quickStart(draft.startAt, new Date(now)).toISOString() }
  return (
    <div className="num space-y-2 text-[14px]">
      <WorstOrderNote order={order} what="bundle" />
      {orders > 0 && (
        <p>
          In the last 90 days, <strong>{reached} of {orders}</strong> orders with these products already had {pieces} pieces or more.
          Buyers like that get the discount too.
        </p>
      )}
      {cheaperPacks(draft, catalog).map(({ label, packPrice, pieces: count, bundlePrice }) => (
        <p key={label}>
          {label} already costs {formatCurrency(packPrice)}. {count} single ones in this bundle cost {formatCurrency(bundlePrice)}, so this
          step gives those buyers nothing new.
        </p>
      ))}
      {draft.startAt !== "" && draft.endAt !== "" && (
        <VoucherLosses vouchers={vouchers} lossWith={(voucher) => stackedBundleLoss(voucher, running, catalog)} />
      )}
      <RestockNote loss={bundleRestockLoss(draft, soldOut, catalog)} what="bundle" />
    </div>
  )
}

function Steps({ tiers, onChange }: { tiers: Tier[]; onChange: (tiers: Tier[]) => void }) {
  const set = (index: number, part: Partial<Tier>) => onChange(tiers.map((tier, at) => (at === index ? { ...tier, ...part } : tier)))
  return (
    <div className="space-y-4">
      <ul className="space-y-4">
        {tiers.map((tier, index) => (
          <li key={index} className="grid grid-cols-[1fr_1fr_2.75rem] items-end gap-3 sm:max-w-[420px]">
            <NumberField id={`step-pieces-${index}`} label="Pieces" value={tier.pieces} onChange={(pieces) => set(index, { pieces })} />
            <NumberField id={`step-percent-${index}`} label="Discount (%)" value={tier.percent} onChange={(percent) => set(index, { percent })} />
            {tiers.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onChange(tiers.filter((_, at) => at !== index))}
                aria-label={`Remove the step for ${tier.pieces} pieces`}
              >
                <X className="size-4" aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {tiers.length < MAX_TIERS && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(addTier(tiers))}>
          <Plus className="size-4" aria-hidden />
          Add a step
        </Button>
      )}
    </div>
  )
}

export function BundleForm({
  catalog, open, start, now, ...plans
}: {
  catalog: ExtrasCatalog
  open: OpenOffer[]
  start: BundleStart | null
  now: string
} & Plans) {
  const offer = useDraft(
    () => firstBundle(crypto.randomUUID(), start, catalog, new Date(now)),
    (draft, at) => checkBundle(draft, catalog, open, at),
    approveBundleDraft,
    now
  )
  const { draft, change } = offer
  const check = <BundleCheck draft={draft} catalog={catalog} now={now} {...plans} />
  const names = catalog.listings.filter((listing) => draft.itemIds.includes(listing.itemId)).map((listing) => listing.label)
  return (
    <div className="space-y-4">
      <GrowSection title="Products" note="Buyers can mix these. All colours and packs count as one piece each.">
        <ProductChecks catalog={catalog} picked={draft.itemIds} onChange={(itemIds) => change({ itemIds })} noteFor={busyNote(open, now)} />
      </GrowSection>

      <GrowSection title="Discount" note="It comes on top of your own sale price. A voucher can be used on the same order.">
        <div className="space-y-5">
          <Steps tiers={draft.tiers} onChange={(tiers) => change({ tiers })} />
          {check}
        </div>
      </GrowSection>

      <OfferDetails offer={offer} name="Bundle name" soonest={SOONEST}>
        <NumberField id="bundle-sets" label="Sets one buyer can get" value={draft.maxSets} onChange={(maxSets) => change({ maxSets })}>
          Shopee discounts full sets. With “buy 2”, 4 pieces are 2 sets. More pieces are at the normal price.
        </NumberField>
      </OfferDetails>

      <OfferReview offer={offer} what="bundle" soonest={SOONEST}>
        <p>
          <strong>{tiersText(draft.tiers)}</strong>, for <strong>{names.join(" and ")}</strong>
          {names.length > 1 && ", also mixed"}.
        </p>
        <p>One buyer can get up to {draft.maxSets} sets.</p>
        {check}
      </OfferReview>
    </div>
  )
}
