import Link from "next/link"

import { cn } from "@/lib/utils"

export const GROW_TABS = [
  { key: "profit", label: "Profit" },
  { key: "ads", label: "Ads" },
  { key: "offers", label: "Offers" },
  { key: "listings", label: "Listings" },
  { key: "customers", label: "Customers" },
] as const
export type GrowTab = (typeof GROW_TABS)[number]["key"]

const PERIODS = [
  { key: "7d", label: "7 days" },
  { key: "28d", label: "28 days" },
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
]

type PillLink = { key: string; label: string; href: string }

function PillNav({ label, links, active, quiet }: { label: string; links: PillLink[]; active: string; quiet?: boolean }) {
  return (
    <nav aria-label={label} className="glass-inset inline-flex h-11 max-w-full items-center overflow-x-auto rounded-full p-1 [scrollbar-width:none]">
      {links.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          scroll={false}
          aria-current={link.key === active ? "page" : undefined}
          className={cn(
            "flex h-full items-center whitespace-nowrap rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-primary sm:px-4 sm:text-sm",
            link.key === active && (quiet ? "bg-secondary/45 text-primary" : "bg-primary text-primary-foreground hover:text-primary-foreground")
          )}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  )
}

export function GrowTabs({ active, period }: { active: GrowTab; period: string }) {
  return (
    <PillNav
      label="Grow sections"
      active={active}
      links={GROW_TABS.map(({ key, label }) => ({ key, label, href: `/grow?tab=${key}&period=${period}` }))}
    />
  )
}

export function PeriodPicker({ active }: { active: string }) {
  return (
    <PillNav
      label="Period"
      quiet
      active={active}
      links={PERIODS.map(({ key, label }) => ({ key, label, href: `/grow?tab=profit&period=${key}` }))}
    />
  )
}
