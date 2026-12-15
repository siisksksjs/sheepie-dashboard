"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import type { ListingKeyword } from "@/lib/grow/queries"
import { cn, formatCurrency } from "@/lib/utils"
import { Tag } from "./tag"

const SHORT_LIST = 10

function Change({ keyword }: { keyword: ListingKeyword }) {
  if (keyword.isNew) return <Tag variant="secondary">New</Tag>
  if (keyword.change === null) return null
  const percent = Math.round(Math.abs(keyword.change) * 100)
  return <Tag variant="outline">{keyword.change > 0 ? `Up ${percent}%` : `Down ${percent}%`}</Tag>
}

export function KeywordTable({ listings }: { listings: { itemId: number; name: string; keywords: ListingKeyword[] }[] }) {
  const [itemId, setItemId] = useState(listings[0].itemId)
  const [showAll, setShowAll] = useState(false)
  const keywords = (listings.find((listing) => listing.itemId === itemId) ?? listings[0]).keywords
  const shown = showAll ? keywords : keywords.slice(0, SHORT_LIST)

  return (
    <div>
      <label className="block max-w-xl text-[13px] font-semibold text-muted-foreground">
        Listing
        <select
          className="workspace-select mt-1.5 font-medium"
          value={itemId}
          onChange={(event) => {
            setItemId(Number(event.target.value))
            setShowAll(false)
          }}
        >
          {listings.map((listing) => (
            <option key={listing.itemId} value={listing.itemId}>{listing.name}</option>
          ))}
        </select>
      </label>
      <table className="num mt-4 w-full text-[14px]">
        <thead className="text-[12px] text-muted-foreground">
          <tr>
            <th className="pb-2 text-left font-semibold">Search</th>
            <th className="pb-2 text-right font-semibold">A month</th>
            <th className="hidden pb-2 text-right font-semibold sm:table-cell">Suggested bid</th>
            <th className="pb-2 pl-4 text-right font-semibold">In title</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((keyword) => (
            <tr key={keyword.keyword} className="border-t border-primary/[0.07]">
              <td className="py-2.5 pr-2">
                <span className="mr-2 break-words font-semibold">{keyword.keyword}</span>
                <Change keyword={keyword} />
              </td>
              <td className="py-2.5 text-right">{keyword.searchVolume.toLocaleString("id-ID")}</td>
              <td className="hidden py-2.5 text-right sm:table-cell">{formatCurrency(keyword.suggestedBid)}</td>
              <td className={cn("py-2.5 pl-4 text-right", keyword.inTitle ? "text-muted-foreground" : "font-semibold")}>
                {keyword.inTitle ? "Yes" : "No"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {keywords.length > SHORT_LIST && (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${keywords.length}`}
        </Button>
      )}
    </div>
  )
}
