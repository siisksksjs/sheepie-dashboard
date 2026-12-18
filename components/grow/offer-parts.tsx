import { wasSeen, type OfferStatus } from "@/lib/grow/extras"
import { formatMoment, formatPercent } from "@/lib/grow/format"
import type { ReachCompared } from "@/lib/grow/reach-query"
import type { Reach } from "@/lib/grow/vouchers"
import { Tag } from "./tag"

const STATUS: Record<OfferStatus, { label: string; variant: "success" | "warning" | "secondary" | "destructive" }> = {
  sending: { label: "Sending", variant: "secondary" },
  scheduled: { label: "Scheduled", variant: "warning" },
  running: { label: "Running", variant: "success" },
  ended: { label: "Ended", variant: "secondary" },
  stopped: { label: "Stopped", variant: "secondary" },
  failed: { label: "Not sent", variant: "destructive" },
  unclear: { label: "Check in Shopee", variant: "destructive" },
}

export const StatusTag = ({ status }: { status: OfferStatus }) => <Tag variant={STATUS[status].variant}>{STATUS[status].label}</Tag>

export const canStop = (status: OfferStatus) => status === "running" || status === "scheduled" || status === "unclear"

export function whenText(offer: { status: OfferStatus; startAt: string; endAt: string; stoppedAt: string | null }): string {
  if (offer.status === "stopped" && !wasSeen(offer)) return "Stopped before it started"
  return `${formatMoment(offer.startAt)} to ${formatMoment(offer.stoppedAt ?? offer.endAt)}`
}

const share = ({ orders, reached }: Reach) => (orders === 0 ? "no orders" : `${formatPercent(reached / orders)} of ${orders} orders`)

/** The share of orders that bought enough, and the same for just before. */
export const ReachLine = ({ label, reach: { days, during, before } }: { label: string; reach: ReachCompared }) => (
  <p>
    {label}: <strong>{share(during)}</strong> in {days} whole days, {share(before)} in the {days} days before
  </p>
)

export function History({ log }: { log: { id: number; at: string; who: string; what: string }[] }) {
  if (log.length === 0) return null
  return (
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
  )
}
