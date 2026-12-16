import { heatColor, monthCells, shortMetric, type CalendarDay, type CalendarMetric } from "@/lib/reports/calendar"
import { formatCompactRupiahAxis } from "@/lib/reports/presentation"
import { cn, formatCurrency } from "@/lib/utils"

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const NO_SALES: CalendarDay = { orders: 0, units: 0, gmv: 0, revenue: 0, items: [] }

/** A rupiah amount in full where it fits, and shortened where it does not. */
function Amount({ value }: { value: number }) {
  return (
    <>
      <span className="@5xl:hidden">{formatCompactRupiahAxis(value)}</span>
      <span className="hidden @5xl:inline">{formatCurrency(value)}</span>
    </>
  )
}

/**
 * One month with a button per day. It follows the width it is given, not the
 * screen's: a narrow cell only has the chosen number, a wide one has everything.
 */
export function SalesCalendar({
  year,
  month,
  days,
  metric,
  max,
  selected,
  onSelect,
}: {
  year: number
  month: number
  days: Record<string, CalendarDay>
  metric: CalendarMetric
  /** The value with the strongest color. */
  max: number
  selected?: string | null
  onSelect: (date: string) => void
}) {
  return (
    <div className="@container">
      <div className="grid grid-cols-7 gap-1 @3xl:gap-2">
        {WEEKDAYS.map((weekday) => (
          <div key={weekday} className="py-1 text-center text-xs font-medium text-muted-foreground @3xl:px-2 @3xl:text-left">
            {weekday}
          </div>
        ))}
        {monthCells(year, month).map((cell, index) => {
          if (!cell) return <div key={`empty-${index}`} aria-hidden="true" />
          const day = days[cell.date] ?? NO_SALES
          const { orders, units, gmv, revenue } = day
          return (
            <button
              key={cell.date}
              type="button"
              aria-label={`Open details for ${cell.date}: ${orders} orders, ${units} units, ${formatCurrency(gmv)} GMV, ${formatCurrency(revenue)} revenue`}
              aria-pressed={selected === undefined ? undefined : selected === cell.date}
              className={cn(
                "flex min-h-13 min-w-0 flex-col items-center gap-1 rounded-md border px-0.5 py-1.5 transition hover:border-primary/60 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 @3xl:min-h-26 @3xl:items-start @3xl:gap-2 @3xl:p-2 @3xl:text-left",
                selected === cell.date && "border-primary ring-1 ring-primary"
              )}
              style={{ backgroundColor: heatColor(day[metric], max) }}
              onClick={() => onSelect(cell.date)}
            >
              <span className={cn("text-xs font-semibold", orders === 0 && "font-normal text-muted-foreground")}>{cell.day}</span>
              {orders > 0 && (
                <>
                  <span className="whitespace-nowrap text-[10px] leading-tight tabular-nums @3xl:hidden">{shortMetric(metric, day[metric])}</span>
                  <span className="hidden space-y-1 whitespace-nowrap text-[11px] leading-tight text-muted-foreground @3xl:block">
                    <span className="block">{orders} orders</span>
                    <span className="block">{units} units</span>
                    <span className="block font-medium text-foreground">
                      GMV <Amount value={gmv} />
                    </span>
                    <span className="block">
                      Revenue <Amount value={revenue} />
                    </span>
                  </span>
                </>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function CalendarLegend() {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-hidden="true">
      <span>Low</span>
      {[0, 0.43, 0.9].map((share) => (
        <span key={share} className="h-3 w-6 rounded border" style={{ backgroundColor: heatColor(share || 0.001, 1) }} />
      ))}
      <span>High</span>
    </div>
  )
}

/** What sold on one day, with the day's totals. */
export function DayItems({ day }: { day: CalendarDay | undefined }) {
  if (!day || day.items.length === 0) {
    return <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Nothing sold on this day.</p>
  }
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        {[
          ["Orders", day.orders],
          ["Units", day.units],
          ["GMV", formatCurrency(day.gmv)],
          ["Revenue", formatCurrency(day.revenue)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ul className="space-y-2">
        {day.items.map((item) => (
          <li key={item.sku} className="rounded-md bg-muted/40 px-3 py-2 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium">{item.name}</span>
              <span className="shrink-0 tabular-nums">{item.quantity} units</span>
            </div>
            <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground tabular-nums">
              <span>GMV {formatCurrency(item.gmv)}</span>
              <span>Revenue {formatCurrency(item.revenue)}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
