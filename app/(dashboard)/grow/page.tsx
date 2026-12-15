import type { Metadata } from "next"

import { AdsTab } from "@/components/grow/ads-tab"
import { GROW_TABS, GrowTabs, type GrowTab } from "@/components/grow/grow-tabs"
import { ProfitTab } from "@/components/grow/profit-tab"
import { PageHeader } from "@/components/ui/page"
import { jakartaDate, resolvePeriod } from "@/lib/grow/dates"
import { getAdsTab, getProfitTab } from "@/lib/grow/queries"

export const metadata: Metadata = {
  title: "Grow",
}

export const dynamic = "force-dynamic"

type GrowParams = { tab?: string | string[]; period?: string | string[] }

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

export default async function GrowPage({ searchParams }: { searchParams: Promise<GrowParams> }) {
  const params = await searchParams
  const tab: GrowTab = GROW_TABS.find(({ key }) => key === first(params.tab))?.key ?? "profit"
  const now = new Date()
  const today = jakartaDate(now)
  const period = resolvePeriod(first(params.period), today)

  return (
    <div>
      <PageHeader title="Grow" description="Shopee only" />
      <div className="mb-4">
        <GrowTabs active={tab} period={period.key} />
      </div>
      {tab === "profit" && <ProfitTab period={period} {...await getProfitTab(period, today)} />}
      {tab === "ads" && <AdsTab {...await getAdsTab(now)} />}
    </div>
  )
}
