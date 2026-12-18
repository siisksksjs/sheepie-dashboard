"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { setFlashSales } from "@/lib/actions/flash-sales"
import type { FlashOption } from "@/lib/grow/flash-sales-query"
import { formatCurrency } from "@/lib/utils"

const NO_ANSWER = "No answer came back. Reload the page to see what was saved."

export function FlashSwitch({ enabled, options, offAmount }: { enabled: boolean; options: FlashOption[]; offAmount: number }) {
  const saved = options.filter((option) => option.chosen).map((option) => option.modelId)
  const [picked, setPicked] = useState(saved)
  const [confirming, setConfirming] = useState(false)
  const [saving, startSaving] = useTransition()
  const changed = picked.length !== saved.length || picked.some((id) => !saved.includes(id))

  function save(on: boolean) {
    startSaving(async () => {
      const result = await setFlashSales({ enabled: on, modelIds: picked }).catch(() => null)
      if (result?.success) {
        toast.success(result.message)
        setConfirming(false)
      } else toast.error(result?.error ?? NO_ANSWER)
    })
  }

  return (
    <div className="space-y-4">
      <ul className="grid gap-2 sm:grid-cols-2">
        {options.map(({ modelId, label, price }) => (
          <li key={modelId}>
            <Label htmlFor={`flash-${modelId}`} className="glass-inset flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] px-3.5 py-3 leading-snug">
              <Checkbox
                id={`flash-${modelId}`}
                checked={picked.includes(modelId)}
                disabled={saving}
                onCheckedChange={(checked) => setPicked(checked === true ? [...picked, modelId] : picked.filter((id) => id !== modelId))}
              />
              <span className="min-w-0 break-words">{label}</span>
              {price !== null && (
                <span className="num ml-auto whitespace-nowrap text-right text-muted-foreground">
                  {formatCurrency(price - offAmount)}
                  <span className="block text-[12px] line-through">{formatCurrency(price)}</span>
                </span>
              )}
            </Label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {!enabled && (
          <Button onClick={() => save(true)} disabled={saving || picked.length === 0}>
            {saving ? "Turning on…" : "Turn on daily flash sales"}
          </Button>
        )}
        {enabled && changed && (
          <Button onClick={() => save(true)} disabled={saving || picked.length === 0}>
            {saving ? "Saving…" : "Save products"}
          </Button>
        )}
        {enabled && (
          <Dialog open={confirming} onOpenChange={setConfirming}>
            <DialogTrigger asChild>
              <Button variant="outline" disabled={saving}>
                Turn off
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Turn off daily flash sales?</DialogTitle>
                <DialogDescription>
                  Booked slots that have not started are deleted on Shopee, and a running one is switched off. Flash sales you made in Seller
                  Centre stay as they are.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setConfirming(false)} disabled={saving}>
                  Keep them on
                </Button>
                <Button variant="destructive" onClick={() => save(false)} disabled={saving}>
                  {saving ? "Turning off…" : "Turn off"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
        {picked.length === 0 && <p className="text-[13px] text-muted-foreground">Choose at least one product.</p>}
      </div>
    </div>
  )
}
