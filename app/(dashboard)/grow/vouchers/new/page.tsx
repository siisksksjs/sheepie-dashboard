import type { Metadata } from "next"
import Link from "next/link"

import { VoucherForm } from "@/components/grow/voucher-form"
import { PageHeader } from "@/components/ui/page"
import { getOfferPlans } from "@/lib/grow/queries"
import { voucherFrom } from "@/lib/grow/vouchers-form"

export const metadata: Metadata = {
  title: "New voucher",
}

export const dynamic = "force-dynamic"
/** Sending a voucher takes several calls to Shopee. */
export const maxDuration = 60

export default async function NewVoucherPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const now = new Date()
  const { extras, vouchers } = await getOfferPlans(now)
  return (
    <div className="mx-auto max-w-[820px]">
      <Link href="/grow?tab=offers" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
        Back to offers
      </Link>
      <PageHeader title="New voucher" description="Buyers who spend enough pay less. Set the lowest spend above what most orders are now, so they have a reason to add something." />
      <VoucherForm
        catalog={extras.catalog}
        gifts={vouchers.gifts}
        extras={vouchers.extras}
        openBundles={vouchers.openBundles}
        soldOut={vouchers.soldOut}
        recent={vouchers.recent}
        skus={vouchers.skus}
        start={voucherFrom(from, vouchers.suggestion, vouchers.vouchers)}
        usedCodes={vouchers.vouchers.map((voucher) => voucher.code)}
        now={now.toISOString()}
      />
    </div>
  )
}
