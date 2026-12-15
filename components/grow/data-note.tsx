import { AlertTriangle } from "lucide-react"
import type { ReactNode } from "react"

import { badgeVariants } from "@/components/ui/badge"
import { formatMoment } from "@/lib/grow/format"
import type { Freshness } from "@/lib/grow/queries"
import { formatCurrency } from "@/lib/utils"

/** When the data was last read, and any failure since. */
export function DataNote({ freshness }: { freshness: Freshness }) {
  const { lastOk, lastFailed } = freshness
  return (
    <div className="space-y-1 text-[12.5px] text-muted-foreground">
      <p>{lastOk ? `Updated ${formatMoment(lastOk)}` : "Not read yet"}</p>
      {lastFailed && (
        <p className="flex items-start gap-1.5 text-[#9b2f1f]">
          <AlertTriangle aria-hidden className="mt-0.5 size-3.5 flex-none" />
          <span className="min-w-0 break-words">
            Last read failed on {formatMoment(lastFailed.at)}: {lastFailed.message}
          </span>
        </p>
      )}
    </div>
  )
}

export function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-[14px] border border-[#d48b2c]/30 bg-[#d48b2c]/10 px-3.5 py-2.5 text-[13.5px] text-[#8a5212]">
      <AlertTriangle aria-hidden className="mt-0.5 size-4 flex-none" />
      <span>{children}</span>
    </p>
  )
}

export function GrowSection({
  title,
  note,
  aside,
  children,
}: {
  title: string
  note?: ReactNode
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="glass min-w-0 rounded-[22px] p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-display text-[20px] font-semibold leading-tight">{title}</h2>
          {note && <p className="mt-1 max-w-[68ch] text-[13.5px] text-muted-foreground">{note}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-sm text-muted-foreground">{children}</p>
}

/** The dashboard badge as a span, so it can sit inside a paragraph. */
export function Tag({ variant, children }: { variant: "warning" | "destructive" | "success" | "secondary" | "outline"; children: ReactNode }) {
  return <span className={badgeVariants({ variant })}>{children}</span>
}

/** An amount for a Stat tile that never breaks in the middle on a phone. */
export function Money({ amount }: { amount: number }) {
  return <span className="block whitespace-nowrap text-[15.5px] sm:text-[22px]">{formatCurrency(amount)}</span>
}
