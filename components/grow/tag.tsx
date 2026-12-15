import type { ReactNode } from "react"

import { badgeVariants } from "@/components/ui/badge"

/** The dashboard badge as a span, so it can sit inside a paragraph. */
export function Tag({ variant, children }: { variant: "warning" | "destructive" | "success" | "secondary" | "outline"; children: ReactNode }) {
  return <span className={badgeVariants({ variant })}>{children}</span>
}
