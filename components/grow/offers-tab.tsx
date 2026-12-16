import type { OfferPrice } from "@/lib/grow/offers-query"
import type { getOffersTab } from "@/lib/grow/queries"
import { formatCurrency } from "@/lib/utils"
import { DataNote, Empty, GrowSection, Warning } from "./data-note"
import { Tag } from "./tag"

function Amount({ label, amount }: { label: string; amount: number | null }) {
  return (
    <dl className="num">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="text-[14.5px] font-semibold">{amount === null ? "–" : formatCurrency(amount)}</dd>
    </dl>
  )
}

function SafePrice({ offer }: { offer: OfferPrice }) {
  const { label, price, safe } = offer
  const losesAlways = safe.asExtra !== null && price < safe.asExtra
  const losesWithAds = !losesAlways && safe.withAds !== null && price < safe.withAds
  return (
    <li className="grid grid-cols-2 gap-x-5 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[1.6fr_0.8fr_0.8fr_0.8fr] md:items-center">
      <div className="col-span-2 min-w-0 md:col-span-1">
        <h3 className="break-words font-body text-[14.5px] font-bold leading-snug">{label}</h3>
        {(losesAlways || losesWithAds || safe.asExtra === null) && (
          <p className="mt-1">
            {losesAlways && <Tag variant="destructive">Can lose money on every order</Tag>}
            {losesWithAds && <Tag variant="warning">Can lose money on ad orders</Tag>}
            {safe.asExtra === null && <Tag variant="secondary">Product cost missing</Tag>}
          </p>
        )}
      </div>
      <div className="col-span-2 md:col-span-1">
        <Amount label="Price now" amount={price} />
      </div>
      <Amount label="Lowest, ad order" amount={safe.withAds} />
      <Amount label="Lowest, as an extra" amount={safe.asExtra} />
    </li>
  )
}

export function OffersTab({ prices, warnings, unlinked, readAt, freshness }: Awaited<ReturnType<typeof getOffersTab>>) {
  return (
    <div className="space-y-4">
      <GrowSection
        title="Prices and discounts to check"
        note="Checked every morning. New ones are in the 08:00 email."
        aside={<DataNote freshness={freshness} />}
      >
        {readAt === null && <Empty>Prices appear here after the first read.</Empty>}
        {readAt !== null && warnings.length === 0 && <Empty>All good. Nothing needs a look.</Empty>}
        {warnings.length > 0 && (
          <ul className="space-y-2.5">
            {warnings.map((warning) => (
              <li key={warning.key}>
                <Warning>{warning.text}</Warning>
              </li>
            ))}
          </ul>
        )}
      </GrowSection>
      {readAt !== null && (
        <GrowSection
          title="Lowest safe prices"
          note="Below these you can lose money. They cover product cost and a Shopee fee of 28%, which is more than most orders pay. An ad order also covers the ads that brought it. An extra is added to an order that already paid for its ads. Packaging is not included."
        >
          {unlinked > 0 && (
            <div className="mb-4">
              <Warning>
                {unlinked === 1 ? "1 option on sale is" : `${unlinked} options on sale are`} not linked to a product, so{" "}
                {unlinked === 1 ? "its price is" : "their prices are"} not checked.
              </Warning>
            </div>
          )}
          {prices.length === 0 ? (
            <Empty>Nothing is on sale right now.</Empty>
          ) : (
            <ul className="divide-y divide-primary/[0.08]">
              {prices.map((offer) => (
                <SafePrice key={offer.key} offer={offer} />
              ))}
            </ul>
          )}
        </GrowSection>
      )}
    </div>
  )
}
