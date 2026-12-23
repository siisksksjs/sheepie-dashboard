"use client"

import { createContext, useCallback, useContext, useEffect, useId, useState } from "react"

import { joinWork, withWork, type Work } from "@/lib/restock/bill-rows"

/** How a part of a row tells the row what goes on in it. Null outside a row. */
export const WorkContext = createContext<((id: string, work: Work | null) => void) | null>(null)

/** Says it on the row around this part, so that it is seen while the row is closed. */
export function useWork({ error = false, saving = false, unsaved = false }: Partial<Work>) {
  const report = useContext(WorkContext)
  const id = useId()
  useEffect(() => {
    report?.(id, { error, saving, unsaved })
    return () => report?.(id, null)
  }, [report, id, error, saving, unsaved])
}

/** For a part that can be closed: gathers what its own parts say, and passes it on to the one around it. */
export function useWorkScope(): { work: Work[]; report: (id: string, work: Work | null) => void } {
  const [parts, setParts] = useState<Record<string, Work>>({})
  const report = useCallback((id: string, work: Work | null) => {
    setParts((current) => withWork(current, id, work))
  }, [])
  const work = Object.values(parts)
  useWork(joinWork(work))
  return { work, report }
}
