"use client"

import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page"

export default function GrowError({ reset }: { reset: () => void }) {
  return (
    <div>
      <PageHeader title="Grow" description="The numbers could not be loaded from the database, so none are shown." />
      <Button onClick={reset}>Try again</Button>
    </div>
  )
}
