import type { Metadata } from "next"
import Link from "next/link"

import { BundleForm } from "@/components/grow/bundle-form"
import { PageHeader } from "@/components/ui/page"
import { bundleFrom } from "@/lib/grow/bundles-form"
import { getOfferPlans } from "@/lib/grow/queries"

export const metadata: Metadata = {
  title: "New bundle deal",
}

export const dynamic = "force-dynamic"
/** Sending a bundle takes several calls to Shopee. */
export const maxDuration = 60

export default async function NewBundlePage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const now = new Date()
  const { extras, vouchers } = await getOfferPlans(now)
  return (
    <div className="mx-auto max-w-[820px]">
      <Link href="/grow?tab=offers" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
        Back to offers
      </Link>
      <PageHeader title="New bundle deal" description="Buyers who take more pieces pay less for each. It works best for products people want two of." />
      <BundleForm
        catalog={extras.catalog}
        open={extras.open}
        vouchers={vouchers.open}
        soldOut={vouchers.soldOut}
        recent={vouchers.recent}
        skus={vouchers.skus}
        start={bundleFrom(from, vouchers.bundleSuggestion, extras.bundles)}
        now={now.toISOString()}
      />
    </div>
  )
}
