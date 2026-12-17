import type { Metadata } from "next"
import Link from "next/link"

import { GiftForm } from "@/components/grow/gift-form"
import { PageHeader } from "@/components/ui/page"
import { startFrom } from "@/lib/grow/extras-form"
import { getOfferPlans } from "@/lib/grow/queries"

export const metadata: Metadata = {
  title: "New gift deal",
}

export const dynamic = "force-dynamic"
/** Sending an offer takes several calls to Shopee. */
export const maxDuration = 60

export default async function NewGiftPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const now = new Date()
  const { extras, vouchers } = await getOfferPlans(now)
  return (
    <div className="mx-auto max-w-[820px]">
      <Link href="/grow?tab=offers" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
        Back to offers
      </Link>
      <PageHeader
        title="New gift deal"
        description="Buyers who spend enough on the main product get something free. Shopee allows a product in one add-on or gift deal at a time, also counting the ones you make in Seller Centre."
      />
      <GiftForm
        catalog={extras.catalog}
        open={extras.open}
        vouchers={vouchers.open}
        start={startFrom(from, extras.giftSuggestion, extras.offers)}
        now={now.toISOString()}
      />
    </div>
  )
}
