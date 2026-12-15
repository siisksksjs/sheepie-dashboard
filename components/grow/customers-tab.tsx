import { Stat } from "@/components/ui/page"
import { jakartaDate } from "@/lib/grow/dates"
import { formatDay, formatPercent } from "@/lib/grow/format"
import type { getCustomersTab } from "@/lib/grow/queries"
import { DataNote, Empty, GrowSection } from "./data-note"

export function CustomersTab({
  since,
  buyers,
  repeatBuyers,
  repeatRate,
  medianDays,
  secondOrder,
  freshness,
}: Awaited<ReturnType<typeof getCustomersTab>>) {
  const most = Math.max(...secondOrder.map(({ orders }) => orders), 1)
  return (
    <div className="space-y-4">
      <GrowSection
        title="Who comes back"
        note={
          <>
            {since && `Counts Shopee orders since ${formatDay(jakartaDate(new Date(since)))}. `}
            Buyers are stored as a scrambled code, with no names or addresses.
          </>
        }
        aside={<DataNote freshness={freshness} />}
      >
        {buyers === 0 ? (
          <Empty>Repeat buyers appear here after the first read.</Empty>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Stat label="Ordered again" value={formatPercent(repeatRate)} />
            <Stat label="Came back" value={repeatBuyers.toLocaleString("id-ID")} note={`of ${buyers.toLocaleString("id-ID")} buyers`} />
            <Stat
              className="col-span-2"
              label="Typical time between orders"
              value={medianDays === null ? "–" : `${Math.round(medianDays)} ${Math.round(medianDays) === 1 ? "day" : "days"}`}
              note="Half of repeat orders come sooner, half later"
            />
          </div>
        )}
      </GrowSection>
      {buyers > 0 && (
        <GrowSection title="What they buy the second time">
          {secondOrder.length === 0 ? (
            <Empty>No buyer has ordered twice yet.</Empty>
          ) : (
            <ul className="max-w-2xl space-y-3.5">
              {secondOrder.map(({ label, orders }) => (
                <li key={label}>
                  <p className="flex justify-between gap-4 text-[14px]">
                    <span className="font-semibold">{label}</span>
                    <span className="num">{orders} {orders === 1 ? "order" : "orders"}</span>
                  </p>
                  <div aria-hidden className="mt-1.5 h-2 rounded-full bg-primary/[0.08]">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(orders / most) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </GrowSection>
      )}
    </div>
  )
}
