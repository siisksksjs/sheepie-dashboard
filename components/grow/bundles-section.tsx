import Link from "next/link"

import { Button } from "@/components/ui/button"
import { tiersText } from "@/lib/grow/bundles"
import type { BundleWithReach } from "@/lib/grow/bundles-query"
import type { ExtrasCatalog } from "@/lib/grow/extras"
import type { Vouchers } from "@/lib/grow/vouchers-query"
import { Empty, GrowSection, Warning } from "./data-note"
import { canStop, History, ReachLine, StatusTag, whenText } from "./offer-parts"
import { StopOffer } from "./stop-offer"

const NEW_BUNDLE = "/grow/bundles/new"

function Bundle({ bundle }: { bundle: BundleWithReach }) {
  const { id, name, items, tiers, maxSets, status, message, reach, log } = bundle
  return (
    <li className="space-y-3 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="break-words font-body text-[15px] font-bold leading-snug">
            {name} <StatusTag status={status} />
          </h3>
          <p className="text-[13.5px] text-muted-foreground">
            {whenText(bundle)}, for {items.map((item) => item.label).join(" and ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`${NEW_BUNDLE}?from=${id}`}>Make a copy</Link>
          </Button>
          {canStop(status) && <StopOffer id={id} name={name} what="bundle" />}
        </div>
      </div>
      <p className="num text-[14px]">
        <strong>{tiersText(tiers)}</strong>
        <span className="text-muted-foreground">, up to {maxSets} sets per buyer</span>
      </p>
      {status === "unclear" && (
        <Warning>{message ?? "Sending was cut off."} Press Stop bundle to clean it up, or look in Seller Centre.</Warning>
      )}
      {status === "failed" && message && <Warning>{message}</Warning>}
      {reach && (
        <div className="num text-[14px]">
          <ReachLine label={`Orders with ${tiers[0].pieces} pieces or more`} reach={reach} />
        </div>
      )}
      <History log={log} />
    </li>
  )
}

function Suggestion({ catalog, suggestion }: { catalog: ExtrasCatalog; suggestion: Vouchers["bundleSuggestion"] }) {
  if (!suggestion) return null
  const labels = suggestion.itemIds.map((itemId) => catalog.listings.find((listing) => listing.itemId === itemId)?.label)
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-[16px] bg-primary/[0.06] p-4">
      <div className="min-w-0 max-w-[62ch] space-y-1">
        <h3 className="font-body text-[15px] font-bold leading-snug">{tiersText(suggestion.tiers)}</h3>
        <p className="text-[14px]">
          For {labels.join(" and ")}. Buyers of one get a reason to take a second, in another colour or for someone else.
        </p>
      </div>
      <Button asChild>
        <Link href={`${NEW_BUNDLE}?from=suggestion`}>Start from this</Link>
      </Button>
    </div>
  )
}

export function BundlesSection({ bundles, bundleSuggestion, catalog }: Pick<Vouchers, "bundles" | "bundleSuggestion"> & { catalog: ExtrasCatalog }) {
  return (
    <GrowSection
      title="Bundle deals"
      note="Money off for buyers who take more pieces. Nothing goes to Shopee until you approve it. Bundle deals you make in Seller Centre are not listed."
      aside={
        <Button asChild variant="outline" size="sm">
          <Link href={NEW_BUNDLE}>New bundle deal</Link>
        </Button>
      }
    >
      <Suggestion catalog={catalog} suggestion={bundleSuggestion} />
      {bundles.length === 0 ? (
        <Empty>No bundle deals yet.</Empty>
      ) : (
        <ul className="divide-y divide-primary/[0.08]">
          {bundles.map((bundle) => (
            <Bundle key={bundle.id} bundle={bundle} />
          ))}
        </ul>
      )}
    </GrowSection>
  )
}
