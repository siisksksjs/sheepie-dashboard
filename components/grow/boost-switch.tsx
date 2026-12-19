"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { setBoost } from "@/lib/actions/boost"
import type { BoostListing } from "@/lib/grow/boost-query"
import { formatMoment } from "@/lib/grow/format"
import { Tag } from "./tag"

const NO_ANSWER = "No answer came back. Reload the page to see what was saved."

function When({ listing, enabled }: { listing: BoostListing; enabled: boolean }) {
  if (!listing.lastBoosted) return <span className="block text-[12.5px] text-muted-foreground">Not boosted by the dashboard yet</span>
  return (
    <span className="num block text-[12.5px] text-muted-foreground">
      Boosted {formatMoment(listing.lastBoosted)}
      {enabled && listing.nextBoost && <>, next {formatMoment(listing.nextBoost)}</>}
    </span>
  )
}

export function BoostSwitch({ enabled, listings }: { enabled: boolean; listings: BoostListing[] }) {
  const saved = listings.filter((listing) => listing.chosen).map((listing) => listing.itemId)
  const [picked, setPicked] = useState(saved)
  const [saving, startSaving] = useTransition()
  const changed = picked.length !== saved.length || picked.some((id) => !saved.includes(id))

  function save(on: boolean) {
    startSaving(async () => {
      const result = await setBoost({ enabled: on, itemIds: on ? picked : [] }).catch(() => null)
      if (result?.success) toast.success(result.message)
      else toast.error(result?.error ?? NO_ANSWER)
    })
  }

  return (
    <div className="space-y-4">
      <ul className="grid gap-2">
        {listings.map((listing) => (
          <li key={listing.itemId}>
            <Label
              htmlFor={`boost-${listing.itemId}`}
              className="glass-inset flex min-h-12 cursor-pointer items-start gap-3 rounded-[14px] px-3.5 py-3 leading-snug"
            >
              <Checkbox
                id={`boost-${listing.itemId}`}
                className="mt-0.5"
                checked={picked.includes(listing.itemId)}
                disabled={saving}
                onCheckedChange={(checked) =>
                  setPicked(checked === true ? [...picked, listing.itemId] : picked.filter((id) => id !== listing.itemId))
                }
              />
              <span className="min-w-0 break-words">
                {listing.name}
                <When listing={listing} enabled={enabled} />
                {listing.refusal && (
                  <span className="mt-1 block text-[12.5px] font-normal">
                    <Tag variant="destructive">Refused by Shopee</Tag> <span className="text-muted-foreground">{listing.refusal}</span>
                  </span>
                )}
              </span>
            </Label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {!enabled && (
          <Button onClick={() => save(true)} disabled={saving || picked.length === 0}>
            {saving ? "Turning on…" : "Turn on auto boost"}
          </Button>
        )}
        {enabled && changed && (
          <Button onClick={() => save(true)} disabled={saving || picked.length === 0}>
            {saving ? "Saving…" : "Save listings"}
          </Button>
        )}
        {enabled && (
          <Button variant="outline" onClick={() => save(false)} disabled={saving}>
            {saving ? "Turning off…" : "Turn off"}
          </Button>
        )}
        {picked.length === 0 && <p className="text-[13px] text-muted-foreground">Choose at least one listing.</p>}
      </div>
    </div>
  )
}
