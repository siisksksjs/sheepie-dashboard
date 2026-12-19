import type { AutoBoost } from "@/lib/grow/boost-query"
import { formatMoment } from "@/lib/grow/format"
import { BoostSwitch } from "./boost-switch"
import { GrowSection, Warning } from "./data-note"

function LastRun({ lastRun }: Pick<AutoBoost, "lastRun">) {
  if (!lastRun || lastRun.status === "off") return <p className="text-[12.5px] text-muted-foreground">Not run since it was turned on</p>
  if (lastRun.status === "failed") {
    return <p className="max-w-[40ch] text-[12.5px] text-[#9b2f1f]">Last run failed on {formatMoment(lastRun.at)}: {lastRun.message}</p>
  }
  return <p className="text-[12.5px] text-muted-foreground">Checked {formatMoment(lastRun.at)}</p>
}

export function BoostSection({ settings, listings, lastRun, failedInARow }: AutoBoost) {
  const free = 5 - settings.itemIds.length
  const stuck = listings.filter((listing) => listing.refusedInARow >= 3)
  return (
    <GrowSection
      title="Auto boost"
      note={`Every hour, at 5 past, the dashboard boosts (Naikkan Produk) each chosen listing whose last boost has ended. A boost lasts 4 hours. Shopee allows 5 boosted listings at a time, so ${free} ${free === 1 ? "stays" : "stay"} free for your own.`}
      aside={settings.enabled ? <LastRun lastRun={lastRun} /> : undefined}
    >
      <div className="space-y-5">
        <BoostSwitch enabled={settings.enabled} listings={listings} />
        {settings.enabled && failedInARow >= 3 && <Warning>Boosting failed {failedInARow} times in a row, so listings are not being boosted.</Warning>}
        {stuck.map((listing) => (
          <Warning key={listing.itemId}>
            Shopee refused {listing.name} {listing.refusedInARow} times in a row: {listing.refusal}
          </Warning>
        ))}
      </div>
    </GrowSection>
  )
}
