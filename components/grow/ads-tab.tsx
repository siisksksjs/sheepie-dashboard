import { Stat } from "@/components/ui/page"
import { formatRoas } from "@/lib/grow/format"
import { balanceIsLow } from "@/lib/grow/pace"
import type { AdsTabCampaign, getAdsTab } from "@/lib/grow/queries"
import { formatCurrency } from "@/lib/utils"
import { AdsTrend } from "./ads-trend"
import { DataNote, Empty, GrowSection, Money } from "./data-note"
import { Tag } from "./tag"

const STATUS_LABELS: Record<string, string> = {
  ongoing: "Running",
  paused: "Paused",
  scheduled: "Scheduled",
  ended: "Ended",
  deleted: "Deleted",
  closed: "Closed",
}

function BudgetMeter({ campaign }: { campaign: AdsTabCampaign }) {
  const { budget, spendToday } = campaign
  if (spendToday === null) return <p className="text-[13px] font-semibold">Not read yet today</p>
  const share = budget > 0 ? Math.min(1, spendToday / budget) : 0
  const text = budget > 0 ? `${formatCurrency(spendToday)} of ${formatCurrency(budget)}` : `${formatCurrency(spendToday)}, no daily limit`
  return (
    <div>
      <p className="num text-[13px] font-semibold">{text}</p>
      {budget > 0 && (
        <div
          className="mt-1.5 h-2 rounded-full bg-primary/[0.08]"
          role="meter"
          aria-label={`${campaign.name} budget used today`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          aria-valuetext={text}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} />
        </div>
      )}
    </div>
  )
}

function Roas({ check }: { check: AdsTabCampaign["roas"] }) {
  const { roas, breakEven, verdict } = check
  return (
    <dl className="num">
      <dt className="text-[12px] text-muted-foreground">ROAS</dt>
      <dd className="text-[14.5px] font-semibold">{formatRoas(roas)}</dd>
      {breakEven !== null && <dd className="text-[12px] text-muted-foreground">Break-even {formatRoas(breakEven)}</dd>}
      {verdict === "below" && (
        <dd className="mt-1">
          <Tag variant="destructive">Below break-even</Tag>
        </dd>
      )}
      {verdict === "loses_before_ads" && (
        <dd className="mt-1">
          <Tag variant="destructive">Loses money before ads</Tag>
        </dd>
      )}
      {verdict === "too_few_clicks" && <dd className="text-[12px] text-muted-foreground">Too few clicks to judge</dd>}
    </dl>
  )
}

function Campaigns({ campaigns }: { campaigns: AdsTabCampaign[] }) {
  return (
    <ul className="divide-y divide-primary/[0.08]">
      {campaigns.map((campaign) => (
        <li
          key={campaign.id}
          className="grid grid-cols-2 gap-x-5 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[1.5fr_1.1fr_0.8fr_0.8fr_0.75fr] md:items-center"
        >
          <div className="col-span-2 min-w-0 md:col-span-1">
            <h3 className="break-words font-body text-[14.5px] font-bold leading-snug">{campaign.name || "Unnamed campaign"}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
              {campaign.rowLabel}
              <Tag variant={campaign.status === "ongoing" ? "success" : "outline"}>
                {STATUS_LABELS[campaign.status] ?? campaign.status}
              </Tag>
            </p>
          </div>
          <div className="col-span-2 md:col-span-1">
            {campaign.status === "ongoing" ? (
              <>
                <p className="mb-0.5 text-[12px] text-muted-foreground">Spent today</p>
                <BudgetMeter campaign={campaign} />
              </>
            ) : (
              <p className="text-[12.5px] text-muted-foreground">Not spending</p>
            )}
          </div>
          <dl className="num">
            <dt className="text-[12px] text-muted-foreground">Spend, 28 days</dt>
            <dd className="text-[14.5px] font-semibold">{formatCurrency(campaign.spend28)}</dd>
          </dl>
          <dl className="num">
            <dt className="text-[12px] text-muted-foreground">Sales from ads</dt>
            <dd className="text-[14.5px] font-semibold">{formatCurrency(campaign.sales28)}</dd>
          </dl>
          <Roas check={campaign.roas} />
        </li>
      ))}
    </ul>
  )
}

export function AdsTab({ balance, daysLeft, averagePerDay, campaigns, trend, totalRoas, freshness }: Awaited<ReturnType<typeof getAdsTab>>) {
  const low = balanceIsLow(daysLeft)
  return (
    <div className="space-y-4">
      <GrowSection
        title="Ad balance"
        note="Ads stop when the balance reaches zero. You get an email when less than 5 days are left."
        aside={<DataNote freshness={freshness.today} />}
      >
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
          <Stat label="Balance" value={balance === null ? "–" : <Money amount={balance} />} />
          <Stat
            label="Lasts about"
            value={daysLeft === null ? "–" : `${Math.floor(daysLeft)} ${Math.floor(daysLeft) === 1 ? "day" : "days"}`}
            note={low ? <Tag variant="destructive">Top up soon</Tag> : undefined}
          />
          <Stat
            className="col-span-2 lg:col-span-1"
            label="Average spend a day"
            value={averagePerDay === null ? "–" : <Money amount={averagePerDay} />}
            note="Last 7 days"
          />
        </div>
      </GrowSection>
      <GrowSection
        title="Campaigns"
        note="ROAS is sales from ads for each rupiah spent, over 28 days. Above break-even, ads pay for themselves after Shopee fees and product cost. Shopee counts anything bought after an ad click, so ROAS can look better than it is."
        aside={<DataNote freshness={freshness.today} />}
      >
        {campaigns.length === 0 ? <Empty>Campaigns appear here after the first read.</Empty> : <Campaigns campaigns={campaigns} />}
      </GrowSection>
      <GrowSection
        title="Last 28 days"
        note={totalRoas === null ? undefined : `ROAS for all ads: ${formatRoas(totalRoas)}`}
        aside={<DataNote freshness={freshness.history} />}
      >
        {trend.length === 0 ? <Empty>The daily trend appears here after the first read.</Empty> : <AdsTrend days={trend} />}
      </GrowSection>
    </div>
  )
}
