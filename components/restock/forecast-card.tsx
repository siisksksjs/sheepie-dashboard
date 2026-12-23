"use client"

import { useState } from "react"

import { Empty, GrowSection, Warning } from "@/components/grow/data-note"
import { Tag } from "@/components/grow/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { addDays } from "@/lib/grow/dates"
import { forecastStock, type Forecast } from "@/lib/grow/forecast"
import type { ForecastItem } from "@/lib/grow/forecast-query"
import { formatDay } from "@/lib/grow/format"

const EVENTS_AHEAD_DAYS = 120
const MAX_UPLIFT = 1_000
const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`

function RunOut({ speed, today, forecast }: { speed: number; today: string; forecast: Forecast }) {
  const { firstRunOut, finalRunOut, gapDays } = forecast
  if (speed === 0) return <p className="text-[14px] font-semibold">No sales</p>
  if (!firstRunOut) return <p className="text-[14px] font-semibold">Over a year</p>
  return (
    <>
      <p className="text-[14px] font-semibold">{firstRunOut === today ? "Out of stock" : formatDay(firstRunOut)}</p>
      {gapDays > 0 && <p className="text-[12.5px] text-[#9b2f1f]">{days(gapDays)} until the next shipment</p>}
      {finalRunOut !== firstRunOut && (
        <p className="text-[12.5px] text-muted-foreground">
          With shipments: {finalRunOut ? formatDay(finalRunOut) : "over a year"}
        </p>
      )}
    </>
  )
}

function OrderBy({ forecast }: { forecast: Forecast }) {
  const { orderBy, worstOrderBy, overdue } = forecast
  if (!orderBy || !worstOrderBy) return <p className="text-[14px] text-muted-foreground">–</p>
  return (
    <>
      <p className="text-[14px] font-semibold">{overdue ? <Tag variant="destructive">Past ideal date</Tag> : formatDay(orderBy)}</p>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
        {overdue && `Was ${formatDay(orderBy)}. `}
        {worstOrderBy !== orderBy && `${formatDay(worstOrderBy)} if shipping is slow`}
      </p>
    </>
  )
}

type Planned = { item: ForecastItem; speeds: { label: string; perDay: number }[]; forecasts: Forecast[][] }

/** One forecast per shipping route and sales speed. */
function plan(item: ForecastItem, today: string, uplift: number): Planned {
  const speeds = [
    { label: "Usual speed", perDay: item.avgDaily },
    { label: "Last 28 days", perDay: item.recentDaily },
  ]
  const forecasts = item.routes.map((route) =>
    speeds.map(({ perDay }) => forecastStock({ ...route, today, stock: item.stock, avgDaily: perDay, upliftPercent: uplift }))
  )
  return { item, speeds, forecasts }
}

const needsAction = ({ forecasts }: Planned) => forecasts.flat().some(({ overdue, gapDays }) => overdue || gapDays > 0)

function Product({ planned: { item, speeds, forecasts }, today }: { planned: Planned; today: string }) {
  const { incoming } = item.routes[0]
  return (
    <li className="py-5 last:pb-0">
      <h3 className="font-body text-[15px] font-bold">
        {item.name} <span className="font-medium text-muted-foreground">{item.sku}</span>
      </h3>
      <p className="num mt-0.5 text-[13px] text-muted-foreground">
        {item.stock.toLocaleString("id-ID")} in stock
        {incoming.map(({ quantity, expected, late }, i) => (
          <span key={i}>
            , {quantity.toLocaleString("id-ID")} more around {formatDay(expected)}
            {late && " (late, so this is a guess)"}
          </span>
        ))}
      </p>
      <table className="num mt-3 w-full max-w-3xl table-fixed">
        <thead className="text-left text-[12.5px] text-muted-foreground">
          <tr>
            <th className="w-[27%] pb-1.5 font-normal"><span className="sr-only">Date</span></th>
            {speeds.map(({ label, perDay }) => (
              <th key={label} className="pb-1.5 pl-2 font-normal">
                <span className="font-semibold">{label}</span>
                <span className="block">{perDay.toLocaleString("id-ID", { maximumFractionDigits: 1 })} a day</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="align-top">
          <tr className="border-t border-primary/[0.07]">
            <th className="py-2.5 text-left text-[13px] font-semibold">Runs out</th>
            {speeds.map(({ label, perDay }, i) => (
              <td key={label} className="py-2.5 pl-2"><RunOut speed={perDay} today={today} forecast={forecasts[0][i]} /></td>
            ))}
          </tr>
          {item.routes.map((route, r) => (
            <tr key={route.mode} className="border-t border-primary/[0.07]">
              <th className="py-2.5 text-left text-[13px] font-semibold">
                Order by {route.mode.toLowerCase()}
                <span className="block text-[12px] font-normal text-muted-foreground">
                  {route.isFallback ? `Up to ${days(route.leadDays)}, not measured yet` : `Takes ${days(route.leadDays)}`}
                </span>
              </th>
              {speeds.map(({ label }, i) => (
                <td key={label} className="py-2.5 pl-2"><OrderBy forecast={forecasts[r][i]} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </li>
  )
}

export function ForecastCard({ items, today }: { items: ForecastItem[] | null; today: string }) {
  const [typed, setTyped] = useState("")
  // The page can be opened for a single product, which is then always shown.
  const single = items?.length === 1
  const [showAll, setShowAll] = useState(single)
  const uplift = Math.min(MAX_UPLIFT, Math.max(0, Number(typed) || 0))
  const planned = (items ?? []).map((item) => plan(item, today, uplift))
  const urgent = planned.filter(needsAction)
  const canWait = planned.filter((product) => !needsAction(product))
  const events = items?.[0]?.routes[0].events.filter((event) => event.start <= addDays(today, EVENTS_AHEAD_DAYS)) ?? []

  return (
    <GrowSection
      title="Run-out details"
      note="Order-by dates leave time for shipping and a safety buffer of 14 days by sea or 7 by air. They do not look at the money. Usual speed is the average since June."
    >
      {items === null && <Warning>The forecast could not be loaded. Reload the page to try again.</Warning>}
      {items?.length === 0 && <Empty>Dates appear here once a product has a shipment or sales history.</Empty>}
      {items && items.length > 0 && (
        <>
          {events.length > 0 && (
            <div className="mb-4 rounded-[16px] border border-primary/[0.08] p-4">
              <label className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[14px] font-semibold">
                What if sale days sell
                <span className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_UPLIFT}
                    placeholder="0"
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                    className="w-20"
                  />
                  % more?
                </span>
              </label>
              <p className="mt-2 text-[12.5px] text-muted-foreground">
                Sale days ahead:{" "}
                {events
                  .map(({ name, start, end }) => `${name} (${start === end ? formatDay(start) : `${formatDay(start)} to ${formatDay(end)}`})`)
                  .join(", ")}
                . This is only a try-out and is not saved.
              </p>
            </div>
          )}
          {urgent.length === 0 && <p className="text-[14px] font-semibold">No product is past its ideal order date or runs out before a shipment.</p>}
          <ul className="divide-y divide-primary/[0.1]">
            {[...urgent, ...(showAll ? canWait : [])].map((product) => (
              <Product key={product.item.sku} planned={product} today={today} />
            ))}
          </ul>
          {!single && canWait.length > 0 && (
            <Button variant="outline" size="sm" className="mt-4" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show fewer" : `Show ${canWait.length} more, not yet urgent`}
            </Button>
          )}
        </>
      )}
    </GrowSection>
  )
}
