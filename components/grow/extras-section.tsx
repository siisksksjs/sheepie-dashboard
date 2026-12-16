import Link from "next/link"

import { Button } from "@/components/ui/button"
import { extraProfit, type OfferStatus } from "@/lib/grow/extras"
import type { Extras, ExtrasOffer } from "@/lib/grow/extras-query"
import { formatMoment } from "@/lib/grow/format"
import type { Freshness } from "@/lib/grow/queries"
import { formatCurrency } from "@/lib/utils"
import { DataNote, Empty, GrowSection, Warning } from "./data-note"
import { StopExtras } from "./stop-extras"
import { Tag } from "./tag"

const NEW_EXTRA = "/grow/extras/new"
const STATUS: Record<OfferStatus, { label: string; variant: "success" | "warning" | "secondary" | "destructive" }> = {
  sending: { label: "Sending", variant: "secondary" },
  scheduled: { label: "Scheduled", variant: "warning" },
  running: { label: "Running", variant: "success" },
  ended: { label: "Ended", variant: "secondary" },
  stopped: { label: "Stopped", variant: "secondary" },
  failed: { label: "Not sent", variant: "destructive" },
  unclear: { label: "Check in Shopee", variant: "destructive" },
}

/** Offers that buyers have been able to see. */
const wasSeen = ({ status, startAt, stoppedAt }: ExtrasOffer) =>
  status === "running" || status === "ended" || (status === "stopped" && stoppedAt !== null && Date.parse(stoppedAt) > Date.parse(startAt))

function Result({ offer }: { offer: ExtrasOffer }) {
  const { result } = offer
  if (!wasSeen(offer)) return null
  if (result.mainOrders === 0) return <p className="text-[13.5px] text-muted-foreground">No orders counted yet.</p>
  return (
    <p className="num text-[14px]">
      <strong>
        {result.takenOrders} of {result.mainOrders}
      </strong>{" "}
      orders took an extra. Profit from extras: <strong>{formatCurrency(result.profit)}</strong>
    </p>
  )
}

function Offer({ offer }: { offer: ExtrasOffer }) {
  const { id, name, mainItems, extras, startAt, endAt, stoppedAt, status, message, log } = offer
  const canStop = status === "running" || status === "scheduled" || status === "unclear"
  return (
    <li className="space-y-3 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="break-words font-body text-[15px] font-bold leading-snug">
            {name} <Tag variant={STATUS[status].variant}>{STATUS[status].label}</Tag>
          </h3>
          <p className="text-[13.5px] text-muted-foreground">
            {status === "stopped" && !wasSeen(offer)
              ? "Stopped before it started"
              : `${formatMoment(startAt)} to ${formatMoment(stoppedAt ?? endAt)}`}
            , with {mainItems.map((item) => item.label).join(" or ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`${NEW_EXTRA}?from=${id}`}>Make a copy</Link>
          </Button>
          {canStop && <StopExtras id={id} name={name} />}
        </div>
      </div>
      <ul className="space-y-1">
        {extras.map((extra) => (
          <li key={`${extra.itemId}:${extra.modelId}`} className="num text-[14px]">
            {extra.label} for <strong>{formatCurrency(extra.price)}</strong>{" "}
            <span className="text-muted-foreground">instead of {formatCurrency(extra.normalPrice)}</span>
          </li>
        ))}
      </ul>
      {status === "unclear" && (
        <Warning>{message ?? "Sending was cut off."} Press Stop offer to clean it up, or look in Seller Centre.</Warning>
      )}
      {status === "failed" && message && <Warning>{message}</Warning>}
      <Result offer={offer} />
      {log.length > 0 && (
        <details className="text-[13px] text-muted-foreground">
          <summary className="w-fit cursor-pointer rounded font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            History
          </summary>
          <ul className="mt-2 space-y-1">
            {log.map((entry) => (
              <li key={entry.id} className="break-words">
                {formatMoment(entry.at)}: {entry.what} ({entry.who})
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

/** The one pair worth trying first, with what it would earn. */
function Suggestion({ catalog, suggestion, settings }: Pick<Extras, "catalog" | "suggestion" | "settings">) {
  const extra = suggestion?.extras[0]
  const main = catalog.listings.find((listing) => listing.itemId === suggestion?.mainItemIds[0])
  const option = catalog.options.find((row) => row.itemId === extra?.itemId && row.modelId === extra?.modelId)
  if (!extra || !main || !option || option.cost === null) return null
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-[16px] bg-primary/[0.06] p-4">
      <div className="min-w-0 max-w-[62ch] space-y-1">
        <h3 className="font-body text-[15px] font-bold leading-snug">
          Try {option.label} with the {main.label}
        </h3>
        <p className="num text-[14px]">
          {formatCurrency(extra.price)} instead of {formatCurrency(option.price)}. Profit about{" "}
          {formatCurrency(extraProfit(extra.price, option.cost, settings.feeRate))} each. You have {option.counted} in stock.
        </p>
      </div>
      <Button asChild>
        <Link href={`${NEW_EXTRA}?from=suggestion`}>Start from this</Link>
      </Button>
    </div>
  )
}

export function ExtrasSection({ catalog, offers, suggestion, settings, freshness }: Extras & { freshness: Freshness }) {
  return (
    <GrowSection
      title="Checkout extras"
      note="Buyers of one product can add another for less, in the same order. Nothing goes to Shopee until you approve it. Sales are counted every morning."
      aside={
        <Button asChild variant="outline" size="sm">
          <Link href={NEW_EXTRA}>Make your own</Link>
        </Button>
      }
    >
      <Suggestion catalog={catalog} suggestion={suggestion} settings={settings} />
      {offers.length === 0 ? (
        <Empty>No offers yet.</Empty>
      ) : (
        <>
          <ul className="divide-y divide-primary/[0.08]">
            {offers.map((offer) => (
              <Offer key={offer.id} offer={offer} />
            ))}
          </ul>
          {offers.some(wasSeen) && (
            <div className="mt-5">
              <DataNote freshness={freshness} />
            </div>
          )}
        </>
      )}
    </GrowSection>
  )
}
