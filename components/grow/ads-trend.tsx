"use client"

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { CHART_AXIS, CHART_GRID, CHART_LINE_CURSOR } from "@/lib/charts/theme"
import { formatDay, formatShortRupiah } from "@/lib/grow/format"
import type { AdDay } from "@/lib/shopee/insights/client"
import { formatCurrency } from "@/lib/utils"

/** The colours Reports uses for sales and cost, with the orange darkened to stay readable on white. */
const SERIES = [
  { key: "broadGmv", label: "Sales from ads", color: "#7457df" },
  { key: "spend", label: "Ad spend", color: "#c9731a" },
] as const

function TrendTooltip({ active, label, payload }: { active?: boolean; label?: string; payload?: { payload: AdDay }[] }) {
  const day = payload?.[0]?.payload
  if (!active || !day) return null
  return (
    <div className="min-w-52 rounded-xl border bg-[#fbfcfe] p-3 text-sm shadow-xl">
      <p className="mb-2 font-semibold">{formatDay(String(label))}</p>
      {SERIES.map(({ key, label: name, color }) => (
        <p key={key} className="num flex items-center justify-between gap-6">
          <span className="flex items-center gap-2 text-muted-foreground">
            <span className="h-0.5 w-3.5 rounded-full" style={{ backgroundColor: color }} />
            {name}
          </span>
          <span className="font-semibold">{formatCurrency(day[key])}</span>
        </p>
      ))}
    </div>
  )
}

export function AdsTrend({ days }: { days: AdDay[] }) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted-foreground">
        {SERIES.map(({ key, label, color }) => (
          <span key={key} className="flex items-center gap-2">
            <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: color }} />
            {label}
          </span>
        ))}
      </div>
      <div className="h-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={days} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid {...CHART_GRID} vertical={false} />
            <XAxis dataKey="date" {...CHART_AXIS} tickFormatter={formatDay} minTickGap={28} />
            <YAxis {...CHART_AXIS} width={84} tickFormatter={formatShortRupiah} />
            <Tooltip cursor={CHART_LINE_CURSOR} content={<TrendTooltip />} />
            {SERIES.map(({ key, label, color }) => (
              <Line
                key={key}
                dataKey={key}
                name={label}
                stroke={color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4.5, stroke: "#fbfcfe", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-[13px]">
        <summary className="w-fit cursor-pointer py-1 font-semibold text-muted-foreground hover:text-primary">Show the numbers</summary>
        <table className="num mt-2 w-full max-w-md">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr>
              <th className="py-1 font-semibold">Day</th>
              <th className="py-1 text-right font-semibold">Ad spend</th>
              <th className="py-1 text-right font-semibold">Sales from ads</th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((day) => (
              <tr key={day.date} className="border-t border-primary/[0.07]">
                <td className="py-1">{formatDay(day.date)}</td>
                <td className="py-1 text-right">{formatCurrency(day.spend)}</td>
                <td className="py-1 text-right">{formatCurrency(day.broadGmv)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}
