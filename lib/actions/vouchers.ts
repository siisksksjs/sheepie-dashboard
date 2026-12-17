"use server"

import type { ServiceResult } from "@/lib/shopee/extras/service"
import { signedIn } from "@/lib/shopee/extras/signed-in"
import { createVoucherDeps } from "@/lib/shopee/vouchers/deps"
import { approveVoucher, stopSavedVoucher } from "@/lib/shopee/vouchers/service"

export async function approveVoucherDraft(draft: unknown): Promise<ServiceResult> {
  return signedIn("voucher", (who, supabase) => approveVoucher(draft, who, createVoucherDeps(supabase)))
}

export async function stopVoucher(id: unknown): Promise<ServiceResult> {
  return signedIn("voucher", (who, supabase) => stopSavedVoucher(id, who, createVoucherDeps(supabase)))
}
