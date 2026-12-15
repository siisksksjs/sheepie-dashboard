"use client"

import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis } from "recharts"

import { CHART_AXIS, CHART_BAR_CURSOR } from "@/lib/charts/theme"
import { formatDay } from "@/lib/grow/format"

type Week = { week: string; count: number }

function WeekTooltip({ active, payload }: { active?: boolean; payload?: { payload: Week }[] }) {
  const week = payload?.[0]?.payload
  if (!active || !week) return null
  return (
    <div className="rounded-xl border bg-[#fbfcfe] px-3 py-2 text-[13px] shadow-xl">
      <span className="font-semibold">{week.count} {week.count === 1 ? "review" : "reviews"}</span>
      <span className="ml-2 text-muted-foreground">week of {formatDay(week.week)}</span>
    </div>
  )
}

/** Every bar carries its number, so nothing depends on hovering. */
export function ReviewsPerWeek({ weeks }: { weeks: Week[] }) {
  return (
    <div>
      <h3 className="font-body text-[15px] font-bold">New reviews a week</h3>
      <div className="mt-2 h-[150px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={weeks} margin={{ top: 20, right: 4, bottom: 0, left: 4 }} accessibilityLayer>
            <XAxis dataKey="week" {...CHART_AXIS} tickFormatter={formatDay} minTickGap={14} />
            <Tooltip cursor={CHART_BAR_CURSOR} content={<WeekTooltip />} />
            <Bar dataKey="count" fill="#213368" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey="count" position="top" fill="var(--muted-foreground)" fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
