"use server"

import type { SupabaseClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"

import { jakartaDate } from "@/lib/grow/dates"
import { must } from "@/lib/grow/load"
import { triggerNotificationSender } from "@/lib/notifications/trigger-sender"
import { resolveRestockItemCosts } from "@/lib/restock/item-costs"
import { parseFreightBill } from "@/lib/restock/plan-forms"
import { loadGoods, recordFreightBill, syncBatchPayments, type StoredGoods } from "@/lib/restock/plan-payments"
import { arrivalBillText, PAYMENTS_NOT_SYNCED } from "@/lib/restock/plan-text"
import { receivedProblem, type ShipmentDates } from "@/lib/restock/shipping-legs"
import { createClient } from "@/lib/supabase/server"
import { createServiceClient } from "@/lib/supabase/service"
import type {
  InventoryPurchaseBatch,
  ShippingMode,
} from "@/lib/types/database.types"

type RestockItemInput = {
  sku: string
  quantity: number
  unit_cost: number | null
}

async function normalizeRestockItems(supabase: Awaited<ReturnType<typeof createClient>>, items: RestockItemInput[]) {
  const candidateItems = items.filter(
    (item) => item.sku && item.quantity > 0 && (item.unit_cost === null || item.unit_cost >= 0),
  )
  const fallbackSkus = Array.from(
    new Set(candidateItems.filter((item) => item.unit_cost === null).map((item) => item.sku)),
  )

  const { data: products, error: productsError } = fallbackSkus.length === 0
    ? { data: [] as Array<{ sku: string; cost_per_unit: number }>, error: null }
    : await supabase
      .from("products")
      .select("sku, cost_per_unit")
      .in("sku", fallbackSkus)

  if (productsError) {
    console.error("Error loading product costs for restock:", productsError)
    return { items: [], missingCostSkus: [], totalAmount: 0, error: "Failed to load product costs" }
  }

  const productCosts = new Map((products || []).map((product) => [product.sku, product.cost_per_unit]))

  return {
    ...resolveRestockItemCosts({
      items: candidateItems,
      productCosts,
    }),
    error: null as string | null,
  }
}

function revalidateRestockCreatePaths() {
  revalidatePath("/restock")
  revalidatePath("/finance")
  revalidatePath("/dashboard")
}

function revalidateRestockArrivalPaths() {
  revalidatePath("/restock")
  revalidatePath("/finance")
  revalidatePath("/dashboard")
  revalidatePath("/ledger")
  revalidatePath("/products")
  revalidatePath("/changelog")
}

/**
 * Brings the planner's bills up to date. The restock is already saved, so nothing here may fail it. What comes back is
 * for the owner to read: `failed` when the work could not even start.
 */
async function syncPayments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  work: (db: SupabaseClient) => Promise<string | undefined>,
  failed: string | undefined,
): Promise<string | undefined> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    // The service client passes every row rule, so it only works for a signed-in user.
    if (!user) throw new Error("no signed-in user")
    return await work(createServiceClient())
  } catch (problem) {
    console.error("Error updating restock payments:", problem instanceof Error ? problem.message : problem)
    return failed
  }
}

export async function createRestock(input: {
  order_date: string
  shipping_mode: ShippingMode
  account_id?: string | null
  vendor?: string | null
  notes?: string | null
  items: RestockItemInput[]
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const normalizedItems = await normalizeRestockItems(supabase, input.items)

  if (normalizedItems.error) {
    return { success: false, error: normalizedItems.error }
  }

  if (normalizedItems.missingCostSkus.length > 0) {
    return {
      success: false,
      error: `Missing product cost for SKU(s): ${normalizedItems.missingCostSkus.join(", ")}`,
    }
  }

  const validItems = normalizedItems.items

  if (validItems.length === 0) {
    return { success: false, error: "At least one valid restock item is required" }
  }

  if (normalizedItems.totalAmount <= 0) {
    return { success: false, error: "Restock total amount must be greater than zero" }
  }

  const trimmedVendor = input.vendor?.trim() || null
  const trimmedNotes = input.notes?.trim() || null

  const { data: batchId, error: rpcError } = await supabase.rpc(
    "create_inventory_purchase_restock",
    {
      target_order_date: input.order_date,
      target_shipping_mode: input.shipping_mode,
      target_account_id: input.account_id || null,
      target_vendor: trimmedVendor,
      target_notes: trimmedNotes,
      target_created_by: user?.id || null,
      target_items: validItems,
    },
  )

  if (rpcError) {
    console.error("Error creating restock batch:", rpcError)
    return { success: false, error: rpcError.message }
  }

  // The page lists the bills that a new shipment lacks, so a failure needs no sentence here.
  await syncPayments(
    supabase,
    (db) => syncBatchPayments(db, { id: batchId, orderDate: input.order_date, items: validItems, shippingMode: input.shipping_mode, isNew: true }),
    undefined,
  )

  const { data: batch, error: batchError } = await supabase
    .from("inventory_purchase_batches")
    .select("*")
    .eq("id", batchId)
    .single()

  if (batchError || !batch) {
    console.error("Error loading created restock batch:", batchError)
    revalidateRestockCreatePaths()
    return { success: true, id: batchId }
  }

  revalidateRestockCreatePaths()

  return {
    success: true,
    data: batch as InventoryPurchaseBatch,
  }
}

export async function updateRestock(input: {
  batch_id: string
  order_date: string
  shipping_mode: ShippingMode
  account_id?: string | null
  vendor?: string | null
  notes?: string | null
  items: RestockItemInput[]
}) {
  const supabase = await createClient()

  const normalizedItems = await normalizeRestockItems(supabase, input.items)

  if (normalizedItems.error) {
    return { success: false, error: normalizedItems.error }
  }

  if (normalizedItems.missingCostSkus.length > 0) {
    return {
      success: false,
      error: `Missing product cost for SKU(s): ${normalizedItems.missingCostSkus.join(", ")}`,
    }
  }

  const validItems = normalizedItems.items

  if (validItems.length === 0) {
    return { success: false, error: "At least one valid restock item is required" }
  }

  if (normalizedItems.totalAmount <= 0) {
    return { success: false, error: "Restock total amount must be greater than zero" }
  }

  const trimmedVendor = input.vendor?.trim() || null
  const trimmedNotes = input.notes?.trim() || null

  // Read now, because the edit replaces it. Without it the edit still goes on.
  const before: StoredGoods | null = await loadGoods(supabase, [input.batch_id])
    .then((goods) => goods.get(input.batch_id) ?? null)
    .catch((problem) => {
      console.error("Error reading a restock before its edit:", problem instanceof Error ? problem.message : problem)
      return null
    })

  const { error: rpcError } = await supabase.rpc("update_inventory_purchase_restock", {
    target_batch_id: input.batch_id,
    target_order_date: input.order_date,
    target_shipping_mode: input.shipping_mode,
    target_account_id: input.account_id || null,
    target_vendor: trimmedVendor,
    target_notes: trimmedNotes,
    target_items: validItems,
  })

  if (rpcError) {
    console.error("Error updating restock batch:", rpcError)
    return { success: false, error: rpcError.message }
  }

  const notice = await syncPayments(
    supabase,
    (db) => syncBatchPayments(db, { id: input.batch_id, orderDate: input.order_date, items: validItems, shippingMode: input.shipping_mode, isNew: false, before }),
    PAYMENTS_NOT_SYNCED,
  )

  revalidateRestockCreatePaths()

  return { success: true, notice }
}

export async function deleteRestock(input: { batch_id: string }) {
  const supabase = await createClient()

  const { error: rpcError } = await supabase.rpc("delete_inventory_purchase_restock", {
    target_batch_id: input.batch_id,
  })

  if (rpcError) {
    console.error("Error deleting restock batch:", rpcError)
    return { success: false, error: rpcError.message }
  }

  revalidateRestockCreatePaths()

  return { success: true }
}

export async function markRestockArrived(input: {
  batch_id: string
  arrival_date: string
  /** The freight bill, if known by now. */
  freight_amount?: number | null
  freight_paid_on?: string | null
}) {
  const supabase = await createClient()

  const { error: rpcError } = await supabase.rpc(
    "process_inventory_purchase_arrival",
    {
      target_batch_id: input.batch_id,
      target_arrival_date: input.arrival_date,
    },
  )

  if (rpcError) {
    console.error("Error processing restock arrival:", rpcError)
    return { success: false, error: rpcError.message }
  }

  const { amount, paidOn, dropped } = parseFreightBill(input.freight_amount, input.freight_paid_on)
  if (dropped) console.error("Ignored a freight amount or paid date that cannot be right for batch", input.batch_id)
  const droppedText = dropped ? arrivalBillText("failed", { amount: dropped === "amount", paidOn: true }) : undefined
  const recorded = await syncPayments(
    supabase,
    (db) => recordFreightBill(db, { batchId: input.batch_id, amount, paidOn, arrivedOn: input.arrival_date }),
    arrivalBillText("failed", { amount: amount !== null, paidOn: paidOn !== null }),
  )
  const notice = dropped === "amount" ? droppedText : recorded ?? droppedText

  revalidateRestockArrivalPaths()

  const notificationResult = await triggerNotificationSender()
  if (!notificationResult.success && !notificationResult.skipped) {
    console.error("Error triggering notification sender after restock arrival:", notificationResult.error)
  }

  return { success: true, notice }
}

/**
 * Records the day the forwarder's warehouse in China got a shipment, or clears it with null. Nothing else depends on
 * it: not the stock, the bills or the plan.
 */
export async function setForwarderReceived(input: {
  batch_id: string
  received_on: string | null
}): Promise<{ success: boolean; error?: string }> {
  const gone = { success: false, error: "That shipment is gone. Refresh the page." }
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) return { success: false, error: "Sign in again to continue." }

    const { batch_id: id, received_on: receivedOn } = input
    if (typeof id !== "string" || id.trim() === "") return gone
    const shipment = must(
      await supabase
        .from("inventory_purchase_batches")
        .select("*")
        .eq("id", id)
        .maybeSingle(),
    ) as ShipmentDates | null
    if (!shipment) return gone

    const problem = receivedOn === null ? null : receivedProblem(receivedOn, shipment, jakartaDate(new Date()))
    if (problem) return { success: false, error: problem }

    // Without the mark the tracking leaves the date alone. The database may not have that column yet.
    const change = { forwarder_received_date: receivedOn, ...(shipment.china_filled_on !== undefined && { china_filled_on: null }) }
    const saved = must(
      await supabase.from("inventory_purchase_batches").update(change).eq("id", id).select("id"),
    ) as unknown[]
    if (saved.length === 0) return gone
  } catch (problem) {
    console.error("Error saving the China warehouse date:", problem instanceof Error ? problem.message : problem)
    return { success: false, error: "That could not be saved. Refresh the page and try again." }
  }

  revalidatePath("/restock")
  return { success: true }
}
