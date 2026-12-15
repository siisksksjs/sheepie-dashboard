import type { Recap } from "@/lib/grow/events"
import { formatDay } from "@/lib/grow/format"
import { formatCurrency } from "@/lib/utils"
import { Empty, GrowSection } from "./data-note"
import { Tag } from "./tag"

const count = (value: number) => value.toLocaleString("id-ID")
const FIELDS = [
  { key: "orders", label: "Orders", format: count },
  { key: "sales", label: "Sales", format: formatCurrency },
  { key: "ads", label: "Ads", format: formatCurrency },
  { key: "profit", label: "Profit", format: formatCurrency },
] as const

export function RecapCard({ recaps }: { recaps: Recap[] }) {
  return (
    <GrowSection
      title="Sale days"
      note="Each sale against normal: the same number of ordinary days, averaged over the 28 before it. Profit is an estimate until Shopee completes the orders."
    >
      {recaps.length === 0 ? (
        <Empty>Sale days appear here after the first ad data is read.</Empty>
      ) : (
        <ul className="divide-y divide-primary/[0.08]">
          {recaps.map(({ event, inProgress, finishedDays, countedDays, actual, normal }) => (
            <li
              key={`${event.name}-${event.start}`}
              className="grid grid-cols-2 gap-x-5 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[1.3fr_0.7fr_1fr_1fr_1fr]"
            >
              <div className="col-span-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 md:col-span-1 md:block">
                <h3 className="font-body text-[15px] font-bold">{event.name}</h3>
                <p className="text-[12.5px] text-muted-foreground">
                  {formatDay(event.start)}
                  {event.end !== event.start && ` to ${formatDay(event.end)}`}
                </p>
                {inProgress && <Tag variant="secondary">Still running</Tag>}
                {countedDays < finishedDays && (
                  <Tag variant="warning">{`Only ${countedDays} of ${finishedDays} days have data`}</Tag>
                )}
              </div>
              {FIELDS.map(({ key, label, format }) => (
                <dl key={key} className="num min-w-0">
                  <dt className="text-[12px] text-muted-foreground">{label}</dt>
                  <dd className="text-[15px] font-semibold">{format(actual[key])}</dd>
                  <dd className="text-[12px] text-muted-foreground">
                    {normal ? `Normal ${format(normal[key])}` : "Not enough history"}
                  </dd>
                </dl>
              ))}
            </li>
          ))}
        </ul>
      )}
    </GrowSection>
  )
}
