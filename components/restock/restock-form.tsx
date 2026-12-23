"use client"

import { Plane, Ship } from "lucide-react"

import { Warning } from "@/components/grow/data-note"
import { Button } from "@/components/ui/button"
import type { ShippingMode } from "@/lib/types/database.types"

export type RestockRow = Awaited<ReturnType<typeof import("@/lib/actions/restock-batches").getInventoryPurchaseBatches>>[number]

export type RestockItemForm = {
  id: string
  sku: string
  quantity: number
  unit_cost: string
}

export const shippingModeOptions: Array<{ value: ShippingMode; label: string; icon: typeof Plane }> = [
  { value: "air", label: "Air", icon: Plane },
  { value: "sea", label: "Sea", icon: Ship },
]

export function createEmptyItem(): RestockItemForm {
  return {
    id: crypto.randomUUID(),
    sku: "",
    quantity: 1,
    unit_cost: "",
  }
}

/** What a save did to the bills, or could not do. It stays until he has read it: it may be about money still to pay. */
export const Notice = ({ children, onDismiss }: { children: string; onDismiss: () => void }) => (
  <div className="grid gap-2">
    <div role="alert"><Warning>{children}</Warning></div>
    <div><Button type="button" variant="outline" size="sm" onClick={onDismiss}>Dismiss</Button></div>
  </div>
)
