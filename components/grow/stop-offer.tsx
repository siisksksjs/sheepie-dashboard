"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { stopBundle } from "@/lib/actions/bundle-deals"
import { stopExtras } from "@/lib/actions/extras"
import { stopVoucher } from "@/lib/actions/vouchers"
import type { OfferKind } from "@/lib/shopee/problems"

const STOP = { offer: stopExtras, voucher: stopVoucher, bundle: stopBundle }

export function StopOffer({ id, name, what = "offer" }: { id: string; name: string; what?: OfferKind }) {
  const [open, setOpen] = useState(false)
  const [stopping, startStopping] = useTransition()

  function stop() {
    startStopping(async () => {
      const result = await STOP[what](id).catch(() => null)
      if (result?.success) {
        toast.success(result.message)
        setOpen(false)
      } else toast.error(result?.error ?? "No answer came back. Reload the page to see if it stopped, or look in Seller Centre.")
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Stop {what}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stop “{name}”?</DialogTitle>
          <DialogDescription>
            Shopee takes it off now. It cannot be started again, but you can make a copy. Orders already placed keep their price.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={stopping}>
            Keep it running
          </Button>
          <Button variant="destructive" onClick={stop} disabled={stopping}>
            {stopping ? "Stopping…" : `Stop ${what}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
