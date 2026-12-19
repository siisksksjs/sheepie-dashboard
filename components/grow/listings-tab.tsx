import { formatPercent } from "@/lib/grow/format"
import type { ListingView, getListingsTab } from "@/lib/grow/queries"
import { BoostSection } from "./boost-section"
import { DataNote, Empty, GrowSection } from "./data-note"
import { KeywordTable } from "./keyword-table"
import { ReviewList } from "./review-list"
import { ReviewsPerWeek } from "./reviews-per-week"
import { Tag } from "./tag"

function AdConversion({ ad }: { ad: ListingView["ad"] }) {
  if (ad.recent === null && ad.before === null) return <p className="text-[13px] text-muted-foreground">No ad clicks</p>
  return (
    <>
      <p className="num text-[15px] font-semibold">
        {formatPercent(ad.recent)} {ad.dropped && <Tag variant="destructive">Dropped</Tag>}
      </p>
      <p className="num text-[12px] text-muted-foreground">
        Was {formatPercent(ad.before)}, {ad.recentClicks.toLocaleString("id-ID")} clicks
      </p>
    </>
  )
}

function AllConversion({ view }: { view: ListingView["view"] }) {
  if (view === null) return <p className="text-[13px] text-muted-foreground">Orders can&apos;t be matched to this listing</p>
  if (view.status === "collecting") {
    return (
      <>
        <p className="text-[14px] font-semibold">Collecting</p>
        <p className="num text-[12px] text-muted-foreground">{view.readings} of 30 days</p>
      </>
    )
  }
  return <p className="num text-[15px] font-semibold">{formatPercent(view.rate)}</p>
}

function Listings({ listings }: { listings: ListingView[] }) {
  return (
    <ul className="divide-y divide-primary/[0.08]">
      {listings.map((listing) => (
        <li
          key={listing.itemId}
          className="grid grid-cols-2 gap-x-5 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[2fr_0.8fr_1.1fr_1fr]"
        >
          <div className="col-span-2 min-w-0 md:col-span-1">
            <h3 className="break-words font-body text-[14.5px] font-bold leading-snug">{listing.name}</h3>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">{listing.rowLabel}</p>
          </div>
          <div className="col-span-2 md:col-span-1">
            <p className="text-[12px] text-muted-foreground">Rating</p>
            <p className="num text-[15px] font-semibold">
              {listing.reviewCount === 0 ? "–" : listing.rating.toFixed(1)}
              <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                {listing.reviewCount} {listing.reviewCount === 1 ? "review" : "reviews"}
              </span>
            </p>
          </div>
          <div>
            <p className="text-[12px] text-muted-foreground">Ad clicks to orders</p>
            <AdConversion ad={listing.ad} />
          </div>
          <div>
            <p className="text-[12px] text-muted-foreground">All views to orders</p>
            <AllConversion view={listing.view} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function ListingsTab({
  listings,
  lowReviews,
  textReviews,
  reviewsPerWeek,
  freshness,
  autoBoost,
}: Awaited<ReturnType<typeof getListingsTab>>) {
  const withKeywords = listings.filter((listing) => listing.keywords.length > 0)
  const hasReviews = reviewsPerWeek.some(({ count }) => count > 0) || lowReviews.length > 0 || textReviews.length > 0
  return (
    <div className="space-y-4">
      <GrowSection
        title="How listings convert"
        note="Ad clicks compares the last 7 days with the 28 before. It is marked as dropped when it falls by 30% or more, with at least 100 clicks."
        aside={<DataNote freshness={freshness.listings} />}
      >
        {listings.length === 0 ? <Empty>Listings appear here after the first read.</Empty> : <Listings listings={listings} />}
      </GrowSection>
      <BoostSection {...autoBoost} />
      <GrowSection
        title="What people search for"
        note="Searches Shopee suggests for each listing. Words that are not in the title yet are worth a look."
        aside={<DataNote freshness={freshness.keywords} />}
      >
        {withKeywords.length === 0 ? (
          <Empty>Keywords are read every Monday and appear here after the first read.</Empty>
        ) : (
          <KeywordTable listings={withKeywords.map(({ itemId, name, keywords }) => ({ itemId, name, keywords }))} />
        )}
      </GrowSection>
      <GrowSection title="Reviews" aside={<DataNote freshness={freshness.reviews} />}>
        {hasReviews ? (
          <div className="space-y-6">
            <ReviewsPerWeek weeks={reviewsPerWeek} />
            <ReviewList low={lowReviews} withText={textReviews} />
          </div>
        ) : (
          <Empty>Reviews appear here after the first read.</Empty>
        )}
      </GrowSection>
    </div>
  )
}
