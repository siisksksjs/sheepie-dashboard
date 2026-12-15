import { Stat } from "@/components/ui/page"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Period } from "@/lib/grow/dates"
import type { Recap } from "@/lib/grow/events"
import { formatDay, formatPercent } from "@/lib/grow/format"
import type { ProfitReport, ProfitRow } from "@/lib/grow/profit"
import type { Freshness } from "@/lib/grow/queries"
import { cn, formatCurrency } from "@/lib/utils"
import { DataNote, Empty, GrowSection, Money, Warning } from "./data-note"
import { PeriodPicker } from "./grow-tabs"
import { RecapCard } from "./recap-card"
import { Tag } from "./tag"

const AMOUNTS = [
  { key: "sales", label: "Sales" },
  { key: "fees", label: "Shopee fees" },
  { key: "cost", label: "Product cost" },
  { key: "ads", label: "Ads" },
] as const

function Profit({ row }: { row: ProfitRow }) {
  return (
    <span className={cn("font-bold", row.profit < 0 && "text-[#9b2f1f]")}>
      {formatCurrency(row.profit)}
      {!row.costComplete && <span className="block text-[11.5px] font-medium text-[#8a5212]">Product cost missing</span>}
    </span>
  )
}

function ProductTable({ report }: { report: ProfitReport }) {
  return (
    <div className="hidden md:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-0">Product</TableHead>
            {AMOUNTS.map(({ key, label }) => (
              <TableHead key={key} className="text-right">{label}</TableHead>
            ))}
            <TableHead className="text-right">Profit</TableHead>
            <TableHead className="pr-0 text-right">Ads share</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="num">
          {report.rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell className="pl-0 font-semibold">
                {row.label}
                {row.units > 0 && <span className="block text-[12px] font-normal text-muted-foreground">{row.units.toLocaleString("id-ID")} units</span>}
              </TableCell>
              {AMOUNTS.map(({ key }) => (
                <TableCell key={key} className="whitespace-nowrap text-right">{formatCurrency(row[key])}</TableCell>
              ))}
              <TableCell className="whitespace-nowrap text-right"><Profit row={row} /></TableCell>
              <TableCell className="pr-0 text-right">{formatPercent(row.adShare)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter className="num bg-transparent">
          <TableRow>
            <TableCell className="pl-0 font-bold">Total</TableCell>
            {AMOUNTS.map(({ key }) => (
              <TableCell key={key} className="whitespace-nowrap text-right font-semibold">{formatCurrency(report.total[key])}</TableCell>
            ))}
            <TableCell className="whitespace-nowrap text-right"><Profit row={report.total} /></TableCell>
            <TableCell className="pr-0 text-right font-semibold">{formatPercent(report.total.adShare)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  )
}

function ProductCards({ rows }: { rows: ProfitRow[] }) {
  return (
    <ul className="divide-y divide-primary/[0.08] md:hidden">
      {rows.map((row) => (
        <li key={row.key} className="py-4 first:pt-0 last:pb-0">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-body text-[15px] font-bold leading-snug">{row.label}</h3>
            <span className="num flex-none text-right text-[15px]"><Profit row={row} /></span>
          </div>
          <dl className="num mt-2 grid grid-cols-2 gap-x-5 gap-y-1 text-[13px]">
            {AMOUNTS.map(({ key, label }) => (
              <div key={key} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">
                  {key === "fees" ? "Fees" : key === "cost" ? "Cost" : label}
                  {key === "ads" && row.adShare !== null && ` (${formatPercent(row.adShare)})`}
                </dt>
                <dd>{formatCurrency(row[key])}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  )
}

export function ProfitTab({
  period,
  report,
  recaps,
  autoTopUp,
  freshness,
}: {
  period: Period
  report: ProfitReport
  recaps: Recap[]
  autoTopUp: boolean | null
  freshness: Freshness
}) {
  const { total, adsMissingDays } = report
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <PeriodPicker active={period.key} />
        <p className="text-[13.5px] text-muted-foreground">
          {formatDay(period.start)} to {formatDay(period.end)}
        </p>
      </div>
      {autoTopUp && <Warning>Automatic ad top-up is on. Ads may be counted twice; check the fees.</Warning>}
      {adsMissingDays > 0 && (
        <Warning>
          Ad data is missing for {adsMissingDays} {adsMissingDays === 1 ? "day" : "days"}, so profit looks higher than it is.
        </Warning>
      )}
      <GrowSection
        title="Profit after ads"
        note="What is left after Shopee fees, product cost and ads. Packaging, salaries and rent are not taken off."
        aside={<DataNote freshness={freshness} />}
      >
        <div className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <Stat
            label="Profit after ads"
            value={<Money amount={total.profit} />}
            note={report.estimate ? <Tag variant="warning">Estimate</Tag> : undefined}
          />
          <Stat label="Sales" value={<Money amount={total.sales} />} />
          <Stat label="Ads" value={<Money amount={total.ads} />} />
          <Stat label="Ads share of sales" value={formatPercent(total.adShare)} />
        </div>
        {report.rows.length === 0 ? (
          <Empty>No Shopee sales or ads in this period.</Empty>
        ) : (
          <>
            <ProductTable report={report} />
            <ProductCards rows={report.rows} />
            <div className="mt-4 space-y-1 text-[12.5px] text-muted-foreground">
              <p>Kits are sold inside the eye mask and earplug listings, which carry their ads.</p>
              {report.estimate && <p>Estimate: Shopee can still change its fees on orders that are not completed.</p>}
              {report.rows.some((row) => row.key === "unassigned") && (
                <p>Unassigned ads: spend Shopee counts for the shop that does not belong to one product.</p>
              )}
            </div>
          </>
        )}
      </GrowSection>
      <RecapCard recaps={recaps} />
    </div>
  )
}
