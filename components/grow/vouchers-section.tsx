import Link from "next/link"

import { Button } from "@/components/ui/button"
import { wasSeen, type ExtrasCatalog } from "@/lib/grow/extras"
import { formatPercent } from "@/lib/grow/format"
import type { Freshness } from "@/lib/grow/queries"
import { discountText, type Shown } from "@/lib/grow/vouchers"
import type { SavedVoucher, Vouchers } from "@/lib/grow/vouchers-query"
import { formatCurrency } from "@/lib/utils"
import { DataNote, Empty, GrowSection, Warning } from "./data-note"
import { canStop, History, StatusTag, whenText } from "./offer-parts"
import { StopOffer } from "./stop-offer"

const NEW_VOUCHER = "/grow/vouchers/new"
const SHOWN_TEXT: Record<Shown, string> = { everyone: "everyone sees it", code: "hidden, only with the code", live: "only in your live" }

const share = ({ orders, reached }: { orders: number; reached: number }) => (orders === 0 ? "no orders" : `${formatPercent(reached / orders)} of ${orders} orders`)

function Result({ voucher, countedAt }: { voucher: SavedVoucher; countedAt: string | null }) {
  const { used, quantity, amount, minSpend, reach } = voucher
  if (!wasSeen(voucher)) return null
  if (countedAt === null || Date.parse(countedAt) < Date.parse(voucher.startAt)) {
    return <p className="text-[13.5px] text-muted-foreground">Uses are not counted yet. The first count is the next morning.</p>
  }
  return (
    <div className="num space-y-1 text-[14px]">
      <p>
        Used <strong>{used.toLocaleString("id-ID")}</strong> of {quantity.toLocaleString("id-ID")} times
        {used > 0 && <>, at most {formatCurrency(used * amount)} off</>}
      </p>
      {reach && (
        <p>
          Orders from {formatCurrency(minSpend)}: <strong>{share(reach.during)}</strong> in {reach.days} whole days,{" "}
          {share(reach.before)} in the {reach.days} days before
        </p>
      )}
    </div>
  )
}

function Voucher({ voucher, countedAt }: { voucher: SavedVoucher; countedAt: string | null }) {
  const { id, name, code, items, shown, minSpend, status, message, log } = voucher
  return (
    <li className="space-y-3 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="break-words font-body text-[15px] font-bold leading-snug">
            {name} <StatusTag status={status} />
          </h3>
          <p className="text-[13.5px] text-muted-foreground">
            {whenText(voucher)}, for {items ? items.map((item) => item.label).join(" or ") : "everything in the shop"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`${NEW_VOUCHER}?from=${id}`}>Make a copy</Link>
          </Button>
          {canStop(status) && <StopOffer id={id} name={name} what="voucher" />}
        </div>
      </div>
      <p className="num text-[14px]">
        <strong>{discountText(voucher)}</strong> from {formatCurrency(minSpend)}
        <span className="text-muted-foreground">
          , code {code}, {SHOWN_TEXT[shown]}
        </span>
      </p>
      {status === "unclear" && (
        <Warning>{message ?? "Sending was cut off."} Press Stop voucher to clean it up, or look in Seller Centre.</Warning>
      )}
      {status === "failed" && message && <Warning>{message}</Warning>}
      <Result voucher={voucher} countedAt={countedAt} />
      <History log={log} />
    </li>
  )
}

function Suggestion({ catalog, suggestion }: { catalog: ExtrasCatalog; suggestion: Vouchers["suggestion"] }) {
  if (!suggestion) return null
  const labels = suggestion.itemIds.map((itemId) => catalog.listings.find((listing) => listing.itemId === itemId)?.label)
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-[16px] bg-primary/[0.06] p-4">
      <div className="min-w-0 max-w-[62ch] space-y-1">
        <h3 className="font-body text-[15px] font-bold leading-snug">
          {discountText(suggestion)} from {formatCurrency(suggestion.minSpend)}
        </h3>
        <p className="text-[14px]">
          For {labels.join(" and ")}. One alone does not reach it, so buyers of one have a reason to add the other.
        </p>
      </div>
      <Button asChild>
        <Link href={`${NEW_VOUCHER}?from=suggestion`}>Start from this</Link>
      </Button>
    </div>
  )
}

export function VouchersSection({ vouchers, suggestion, catalog, freshness }: Vouchers & { catalog: ExtrasCatalog; freshness: Freshness }) {
  return (
    <GrowSection
      title="Vouchers"
      note="Money off for buyers who spend enough. Nothing goes to Shopee until you approve it. Uses are counted every morning. Vouchers you make in Seller Centre are not listed."
      aside={
        <Button asChild variant="outline" size="sm">
          <Link href={NEW_VOUCHER}>New voucher</Link>
        </Button>
      }
    >
      <Suggestion catalog={catalog} suggestion={suggestion} />
      {vouchers.length === 0 ? (
        <Empty>No vouchers yet.</Empty>
      ) : (
        <>
          <ul className="divide-y divide-primary/[0.08]">
            {vouchers.map((voucher) => (
              <Voucher key={voucher.id} voucher={voucher} countedAt={freshness.lastOk} />
            ))}
          </ul>
          {vouchers.some(wasSeen) && (
            <div className="mt-5">
              <DataNote freshness={freshness} />
            </div>
          )}
        </>
      )}
    </GrowSection>
  )
}
