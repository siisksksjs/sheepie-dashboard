"use client"

import { useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { saveGrowSettings } from "@/lib/actions/extras"
import { parseRupiah } from "@/lib/grow/extras-form"
import type { GrowSettings } from "@/lib/grow/settings"

/** The two costs that Shopee and the product list cannot tell. */
export function CostSettings({ feeRate, packagingCost }: GrowSettings) {
  const savedFee = String(Math.round(feeRate * 1000) / 10)
  const [open, setOpen] = useState(false)
  const [fee, setFee] = useState(savedFee)
  const [packaging, setPackaging] = useState(String(packagingCost))
  const [saving, startSaving] = useTransition()

  function change(next: boolean) {
    if (next) {
      setFee(savedFee)
      setPackaging(String(packagingCost))
    }
    setOpen(next)
  }

  function save(event: FormEvent) {
    event.preventDefault()
    startSaving(async () => {
      const result = await saveGrowSettings({ feePercent: Number(fee.replace(",", ".")), packagingCost: parseRupiah(packaging) }).catch(
        () => null
      )
      if (!result?.success) {
        toast.error(result?.error ?? "No answer came back. Try again.")
        return
      }
      toast.success(result.message)
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Change costs
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={save} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Costs per order</DialogTitle>
            <DialogDescription>The fee counts for every safe price. Packaging only counts for ad orders.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="cost-fee">Shopee fee (%)</Label>
            <Input id="cost-fee" inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} aria-describedby="cost-fee-help" />
            <p id="cost-fee-help" className="text-[13px] text-muted-foreground">
              Most orders pay about 23%. 28% also covers orders with affiliate or voucher costs.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-packaging">Packaging for one order (Rp)</Label>
            <Input id="cost-packaging" inputMode="numeric" value={packaging} onChange={(event) => setPackaging(event.target.value)} aria-describedby="cost-packaging-help" />
            <p id="cost-packaging-help" className="text-[13px] text-muted-foreground">
              Box, tape and card. Checkout extras go in the same box, so they do not pay for it again.
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save costs"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
