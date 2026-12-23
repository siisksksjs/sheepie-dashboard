"use client"

import { useMemo, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { toast } from "sonner"
import { AlertTriangle, PackagePlus, Plus } from "lucide-react"

import { createRestock } from "@/lib/actions/restock"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { PageHeader } from "@/components/ui/page"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { formatCurrency, formatDate, getJakartaToday } from "@/lib/utils"
import type { ForecastItem } from "@/lib/grow/forecast-query"
import { billsNeedLook } from "@/lib/restock/bill-rows"
import type { PlannedOrder } from "@/lib/restock/plan"
import type { RestockPlanData } from "@/lib/restock/plan-query"
import { itemsText, orderFailureText, productLabel } from "@/lib/restock/plan-text"
import { billsNow, openedOrderDate, startingMode, type OrderDate } from "@/lib/restock/plan-view"
import { deliveredGoods, hasForwarderDate, measuredLegs, withReceipts } from "@/lib/restock/shipping-legs"
import { ForecastCard } from "./forecast-card"
import { ForwarderDate } from "./forwarder-date"
import { OnTheWay } from "./on-the-way"
import { BillsUnavailable, PlanBoundary, PlanUnavailable, ShipmentsUnavailable } from "./plan-boundary"
import { PlanCard } from "./plan-card"
import { PlanPayments } from "./plan-payments"
import { createEmptyItem, Notice, shippingModeOptions, type RestockItemForm, type RestockRow } from "./restock-form"
import { RestockTabs } from "./restock-tabs"
import type {
  Product,
  RestockTrackingRow,
  ShippingMode,
} from "@/lib/types/database.types"

type Props = {
  /** Null when they could not be loaded. */
  restocks: RestockRow[] | null
  products: Product[]
  images: Record<string, string>
  forecast: ForecastItem[] | null
  /** Null when it could not be loaded, left out when the page is about one product. */
  plan?: RestockPlanData | null
  /** Every receipt number with its tracking. Null when it could not be loaded, left out while the database has no place for it. */
  tracking?: RestockTrackingRow[] | null
  today: string
  focusSku?: string
  initialQuantity?: number
  createInitially?: boolean
}

type OrderForm = { orderDate: OrderDate; shippingMode: ShippingMode; vendor: string; notes: string; purchaseItems: RestockItemForm[] }

function getModeLabel(mode: ShippingMode | null) {
  return mode ? mode.toUpperCase() : "-"
}

function getLeadDays(orderDate: string, arrivalDate: string | null) {
  if (!arrivalDate) {
    return null
  }

  const diffMs = new Date(`${arrivalDate}T00:00:00.000Z`).getTime()
    - new Date(`${orderDate}T00:00:00.000Z`).getTime()

  if (!Number.isFinite(diffMs) || diffMs < 0) {
    return null
  }

  return Math.round(diffMs / 86_400_000)
}

/** Tells apart buttons that read the same. */
const aboutShipment = (restock: RestockRow) =>
  `ordered ${formatDate(restock.order_date)}, ${restock.items.map((item) => productLabel(item.product_name, item.variant)).join(", ")}`

/** Beside the tab's name. It reads every bill, so it stands in a boundary of its own: one that cannot be read takes only this away. */
function BillsMark({ plan, today }: { plan: RestockPlanData; today: string }) {
  const due = billsNow(plan.payments, today, plan.balance?.source ?? null).due.count
  if (due > 0) return ` (${due} due)`
  if (!billsNeedLook(plan, today)) return null
  return <><AlertTriangle aria-hidden className="ml-1 size-3.5 text-[#8a5212] in-data-[state=active]:text-current" /><span className="sr-only">, something to check</span></>
}

export function RestockClient({ restocks: stored, products, images, forecast, plan, tracking, today, focusSku, initialQuantity = 1, createInitially = false }: Props) {
  const router = useRouter()
  const [isCreating, startCreateTransition] = useTransition()
  const [createOpen, setCreateOpen] = useState(createInitially)
  const [createError, setCreateError] = useState<string | null>(null)
  const [purchaseItems, setPurchaseItems] = useState<RestockItemForm[]>(() => [{ ...createEmptyItem(), sku: focusSku ?? "", quantity: initialQuantity }])
  const [orderDate, setOrderDate] = useState<OrderDate>(() => ({ date: getJakartaToday(), typed: false }))
  const [shippingMode, setShippingMode] = useState<ShippingMode>(startingMode(null))
  const [vendor, setVendor] = useState("")
  const [notes, setNotes] = useState("")
  /** What the form held before the plan filled it in. Null unless the plan opened it. */
  const [beforePlan, setBeforePlan] = useState<OrderForm | null>(null)
  /** The save that is running, and whether its form was closed under it. */
  const sending = useRef<{ formClosed: boolean } | null>(null)
  /** A plan order that failed after its form was closed, so the form cannot say it. */
  const [lostOrder, setLostOrder] = useState<string | null>(null)
  const restocks = useMemo(() => (stored ?? []).map((restock) => withReceipts(restock, tracking)), [stored, tracking])
  const focusedProduct = products.find((product) => product.sku === focusSku)
  const relevantRestocks = useMemo(() => focusSku ? restocks.filter((restock) => restock.items.some((item) => item.sku === focusSku)) : restocks, [restocks, focusSku])

  const inTransitRestocks = useMemo(
    () => relevantRestocks.filter((restock) => restock.restock_status === "in_transit"),
    [relevantRestocks],
  )
  const arrivedRestocks = useMemo(
    () => relevantRestocks.filter((restock) => restock.restock_status === "arrived"),
    [relevantRestocks],
  )
  const averages = useMemo(() => (stored === null ? null : measuredLegs(restocks)), [stored, restocks])
  const delivered = useMemo(() => deliveredGoods(restocks), [restocks])
  const showsForwarder = arrivedRestocks.some(hasForwarderDate)

  const updatePurchaseItem = (id: string, field: keyof RestockItemForm, value: string | number) => {
    setPurchaseItems((current) =>
      current.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    )
  }

  const addPurchaseItem = () => {
    setPurchaseItems((current) => [...current, createEmptyItem()])
  }

  const removePurchaseItem = (id: string) => {
    setPurchaseItems((current) => {
      if (current.length === 1) {
        return current
      }

      return current.filter((item) => item.id !== id)
    })
  }

  const resetForm = () => {
    setOrderDate({ date: getJakartaToday(), typed: false })
    setShippingMode(startingMode(null))
    setVendor("")
    setNotes("")
    setPurchaseItems([createEmptyItem()])
  }

  const fillForm = (form: OrderForm) => {
    setOrderDate(form.orderDate)
    setShippingMode(form.shippingMode)
    setVendor(form.vendor)
    setNotes(form.notes)
    setPurchaseItems(form.purchaseItems)
  }

  const openCreate = () => {
    setOrderDate((current) => openedOrderDate(current, getJakartaToday()))
    setCreateOpen(true)
  }

  const logPlannedOrder = ({ sku, quantity }: PlannedOrder) => {
    setBeforePlan({ orderDate, shippingMode, vendor, notes, purchaseItems })
    fillForm({ orderDate: { date: getJakartaToday(), typed: false }, shippingMode: "sea", vendor: "", notes: "", purchaseItems: [{ ...createEmptyItem(), sku, quantity }] })
    setCreateError(null)
    setCreateOpen(true)
  }

  /** Takes the plan's order out of the form again, so that the next supplier order does not start with it. */
  const changeCreateOpen = (open: boolean) => {
    setCreateOpen(open)
    if (!open && sending.current) sending.current.formClosed = true
    if (open || !beforePlan) return
    fillForm(beforePlan)
    setBeforePlan(null)
    setCreateError(null)
  }

  const handleCreateRestock = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCreateError(null)
    const sent = { formClosed: false }
    sending.current = sent
    // Read now: by the time the answer comes, the form may hold another order.
    const planOrder = beforePlan && itemsText(purchaseItems, plan?.names ?? {})

    startCreateTransition(async () => {
      const result = await createRestock({
        order_date: orderDate.date,
        shipping_mode: shippingMode,
        vendor: vendor || null,
        notes: notes || null,
        items: purchaseItems.map((item) => ({
          sku: item.sku,
          quantity: item.quantity,
          unit_cost: item.unit_cost === "" ? null : Number(item.unit_cost),
        })),
      }).catch(() => null)
      sending.current = null
      const failed = !result?.success
      // Null when no answer came back.
      const serverError = result ? result.error || "Failed to create restock" : null

      // Its form has already gone back to what it held before the plan.
      if (planOrder && sent.formClosed) {
        if (failed) {
          const message = orderFailureText(serverError, planOrder)
          setLostOrder(message)
          toast.error(message)
        } else {
          router.refresh()
        }
        return
      }

      if (failed) {
        setCreateError(orderFailureText(serverError, null))
        return
      }

      resetForm()
      // An order typed earlier and not saved is still there after the plan's one.
      if (beforePlan) fillForm(beforePlan)
      setBeforePlan(null)
      setCreateOpen(false)
      router.refresh()
    })
  }

  const runOut = <ForecastCard items={forecast} today={today} />
  const noPlan = <><PlanUnavailable />{runOut}</>
  const onTheWay = <OnTheWay shipments={stored === null ? null : inTransitRestocks} lacksTracking={tracking === null} products={products} images={images} plan={plan} today={today} />
  const history = (
    <Card>
      <CardHeader>
        <CardTitle>Delivery history</CardTitle>
        <CardDescription>
          Completed batches that already posted inventory into the ledger.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {stored === null ? <ShipmentsUnavailable /> : arrivedRestocks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No completed arrivals yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order Date</TableHead>
                {showsForwarder && <TableHead>China Warehouse</TableHead>}
                <TableHead>Arrival Date</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Lead Days</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {arrivedRestocks.map((restock) => {
                const leadDays = getLeadDays(restock.order_date, restock.arrival_date)

                return (
                  <TableRow key={restock.id}>
                    <TableCell>{formatDate(restock.order_date)}</TableCell>
                    {showsForwarder && (
                      <TableCell className="min-w-[170px]">
                        <ForwarderDate shipment={restock} about={aboutShipment(restock)} today={today} />
                      </TableCell>
                    )}
                    <TableCell>{restock.arrival_date ? formatDate(restock.arrival_date) : "-"}</TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        {restock.items.length === 0 ? (
                          <span className="text-muted-foreground">-</span>
                        ) : (
                          restock.items.map((item) => (
                            <div key={item.id}>
                              <div className="font-medium">{productLabel(item.product_name, item.variant)}</div>
                              <div className="text-xs text-muted-foreground">
                                {item.sku} x{item.quantity}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">{leadDays === null ? "-" : `${leadDays}d`}</TableCell>
                    <TableCell className="font-medium">{restock.vendor || "Restock Batch"}</TableCell>
                    <TableCell>{getModeLabel(restock.shipping_mode)}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="capitalize">
                        {restock.restock_status.replace("_", " ")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">{formatCurrency(restock.total_amount)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )

  return (
    <div className="space-y-5">
      <PageHeader title="Restock" description="From supplier order to warehouse shelf. Keep your incoming stock in view." actions={<Button onClick={openCreate}><Plus className="mr-2 size-4" /> New supplier order</Button>} />
      {focusedProduct && <div className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm"><span>Showing batches containing <strong>{focusedProduct.name}</strong></span><Link href="/restock" className="text-xs font-bold">Show all products</Link></div>}
      {lostOrder && <Notice onDismiss={() => setLostOrder(null)}>{lostOrder}</Notice>}
      {plan === undefined ? (
        <>
          {runOut}
          <div id="in-transit" className="scroll-mt-6">{onTheWay}</div>
          {history}
        </>
      ) : (
        <RestockTabs
          tabs={[
            {
              id: "plan",
              label: "Plan",
              content: (
                <PlanBoundary fallback={noPlan}>
                  {plan ? <PlanCard plan={plan} averages={averages} delivered={delivered} today={today} onLogOrder={logPlannedOrder} /> : noPlan}
                  {/* Not beside a plan: it counts other shipping days, so one shipment would have two arrival dates. */}
                  {plan && !plan.input && runOut}
                </PlanBoundary>
              ),
            },
            {
              id: "restock-payments",
              label: <>Bills{plan && <PlanBoundary fallback={null}><BillsMark plan={plan} today={today} /></PlanBoundary>}</>,
              content: plan
                ? <PlanBoundary fallback={<BillsUnavailable />}><PlanPayments plan={plan} today={today} /></PlanBoundary>
                : <BillsUnavailable />,
            },
            { id: "in-transit", label: inTransitRestocks.length > 0 ? `On the way (${inTransitRestocks.length})` : "On the way", content: onTheWay },
            { id: "history", label: "History", content: history },
          ]}
        />
      )}
      <Dialog open={createOpen} onOpenChange={changeCreateOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-[720px]">
          <DialogHeader><DialogTitle>New supplier order</DialogTitle><DialogDescription>Record the purchase now. Stock will be added when you confirm arrival.</DialogDescription></DialogHeader>
            <form onSubmit={handleCreateRestock} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="order_date">China Order Date *</Label>
                  <Input
                    id="order_date"
                    type="date"
                    value={orderDate.date}
                    onChange={(event) => setOrderDate({ date: event.target.value, typed: true })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label>Shipping Mode *</Label>
                  <Select value={shippingMode} onValueChange={(value) => setShippingMode(value as ShippingMode)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {shippingModeOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="vendor">Vendor</Label>
                  <Input
                    id="vendor"
                    value={vendor}
                    onChange={(event) => setVendor(event.target.value)}
                    placeholder="Supplier name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="notes">Notes</Label>
                  <Textarea
                    id="notes"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Optional shipping notes or problem context"
                  />
                </div>
              </div>

              <div className="space-y-3 border-t pt-4">
                <div className="flex items-center justify-between">
                  <Label>Restock Items *</Label>
                  <Button type="button" variant="outline" size="sm" onClick={addPurchaseItem}>
                    <PackagePlus className="mr-2 h-4 w-4" />
                    Add Item
                  </Button>
                </div>

                {purchaseItems.map((item) => (
                  <div key={item.id} className="grid items-end gap-3 md:grid-cols-[1.5fr_0.7fr_0.9fr_auto]">
                    <div className="space-y-2">
                      <Label>Product *</Label>
                      <Select value={item.sku} onValueChange={(value) => updatePurchaseItem(item.id, "sku", value)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select product" />
                        </SelectTrigger>
                        <SelectContent>
                          {products.map((product) => (
                            <SelectItem key={product.id} value={product.sku}>
                              {product.sku} - {product.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Qty *</Label>
                      <Input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(event) =>
                          updatePurchaseItem(item.id, "quantity", parseInt(event.target.value, 10) || 0)
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Unit Cost</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Optional, 0 uses product cost"
                        value={item.unit_cost}
                        onChange={(event) =>
                          updatePurchaseItem(item.id, "unit_cost", event.target.value)
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Leave blank or use 0 to fall back to the product cost.
                      </p>
                    </div>
                    <Button type="button" variant="ghost" onClick={() => removePurchaseItem(item.id)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>

              {createError && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {createError}
                </div>
              )}

              <Button type="submit" disabled={isCreating}>
                {isCreating ? "Saving..." : "Save supplier order"}
              </Button>
            </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
