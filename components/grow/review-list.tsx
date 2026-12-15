"use client"

import { Star } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { formatDay } from "@/lib/grow/format"
import type { ReviewView } from "@/lib/grow/queries"
import type { ReviewTopic } from "@/lib/grow/reviews"
import { Tag } from "./tag"

const SHORT_LIST = 8
const TOPICS: { key: ReviewTopic; label: string }[] = [
  { key: "comfort", label: "Comfort" },
  { key: "size", label: "Size" },
  { key: "delivery", label: "Delivery" },
  { key: "material", label: "Material" },
  { key: "noise", label: "Noise" },
  { key: "smell", label: "Smell" },
]
const topicLabel = (topic: ReviewTopic) => TOPICS.find(({ key }) => key === topic)?.label ?? topic

function Stars({ count }: { count: number }) {
  return (
    <span role="img" aria-label={`${count} of 5 stars`} className="inline-flex gap-0.5">
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} aria-hidden className={i < count ? "size-3.5 fill-[#e3a24a] text-[#e3a24a]" : "size-3.5 text-primary/20"} />
      ))}
    </span>
  )
}

function Reviews({ title, reviews, empty }: { title: string; reviews: ReviewView[]; empty: string }) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? reviews : reviews.slice(0, SHORT_LIST)
  return (
    <div>
      <h3 className="font-body text-[15px] font-bold">
        {title} <span className="num font-medium text-muted-foreground">{reviews.length}</span>
      </h3>
      {reviews.length === 0 && <p className="mt-2 text-[13.5px] text-muted-foreground">{empty}</p>}
      <ul className="mt-2 divide-y divide-primary/[0.08]">
        {shown.map((review) => (
          <li key={review.id} className="py-3">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
              <Stars count={review.stars} />
              <span className="font-semibold text-foreground">{review.product}</span>
              <span>{formatDay(review.day)}</span>
            </p>
            <p className={review.body ? "mt-1 max-w-[72ch] whitespace-pre-line break-words text-[14px]" : "mt-1 text-[13.5px] text-muted-foreground"}>
              {review.body ?? "No text"}
            </p>
            {review.topics.length > 0 && (
              <p className="mt-1.5 flex flex-wrap gap-1.5">
                {review.topics.map((topic) => (
                  <Tag key={topic} variant="outline">{topicLabel(topic)}</Tag>
                ))}
              </p>
            )}
          </li>
        ))}
      </ul>
      {reviews.length > SHORT_LIST && (
        <Button variant="outline" size="sm" className="mt-2" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${reviews.length}`}
        </Button>
      )}
    </div>
  )
}

export function ReviewList({ low, withText }: { low: ReviewView[]; withText: ReviewView[] }) {
  const [product, setProduct] = useState("")
  const [topic, setTopic] = useState("")
  const products = [...new Set([...low, ...withText].map((review) => review.product))].sort()
  const matches = (review: ReviewView) =>
    (!product || review.product === product) && (!topic || review.topics.includes(topic as ReviewTopic))

  return (
    <div className="space-y-5">
      <div className="grid max-w-xl grid-cols-2 gap-2.5">
        <select aria-label="Product" className="workspace-select" value={product} onChange={(event) => setProduct(event.target.value)}>
          <option value="">All products</option>
          {products.map((name) => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="Topic" className="workspace-select" value={topic} onChange={(event) => setTopic(event.target.value)}>
          <option value="">All topics</option>
          {TOPICS.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <Reviews title="3 stars or fewer" reviews={low.filter(matches)} empty="No low reviews here." />
      <Reviews title="All reviews with text" reviews={withText.filter(matches)} empty="No reviews match these filters." />
    </div>
  )
}
