import type { Metadata } from "next"
import Link from "next/link"

import { ExtrasForm } from "@/components/grow/extras-form"
import { PageHeader } from "@/components/ui/page"
import type { DraftStart } from "@/lib/grow/extras-form"
import type { Extras } from "@/lib/grow/extras-query"
import { getExtras } from "@/lib/grow/queries"

export const metadata: Metadata = {
  title: "New checkout extra",
}

export const dynamic = "force-dynamic"
/** Sending an offer takes several calls to Shopee. */
export const maxDuration = 60

function startFrom(from: string | string[] | undefined, { offers, suggestion }: Extras): DraftStart | null {
  if (from === "suggestion") return suggestion
  const offer = offers.find(({ id }) => id === from)
  if (!offer) return null
  return { name: offer.name, perOrder: offer.perOrder, extras: offer.extras, mainItemIds: offer.mainItems.map((item) => item.itemId) }
}

export default async function NewExtraPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const now = new Date()
  const extras = await getExtras(now)
  return (
    <div className="mx-auto max-w-[820px]">
      <Link href="/grow?tab=offers" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
        Back to offers
      </Link>
      <PageHeader
        title="New checkout extra"
        description="Shopee allows a product in one add-on or gift deal at a time. Gift deals you make in Seller Centre count too."
      />
      <ExtrasForm
        catalog={extras.catalog}
        open={extras.open}
        feeRate={extras.settings.feeRate}
        start={startFrom(from, extras)}
        now={now.toISOString()}
      />
    </div>
  )
}
