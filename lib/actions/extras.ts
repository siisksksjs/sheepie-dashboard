"use server"

import { createExtrasDeps } from "@/lib/shopee/extras/deps"
import { approveOffer, stopSavedOffer, updateSettings, type ServiceResult } from "@/lib/shopee/extras/service"
import { signedIn } from "@/lib/shopee/extras/signed-in"

export async function approveExtras(draft: unknown): Promise<ServiceResult> {
  return signedIn("offer", (who, supabase) => approveOffer(draft, who, createExtrasDeps(supabase)))
}

export async function stopExtras(id: unknown): Promise<ServiceResult> {
  return signedIn("offer", (who, supabase) => stopSavedOffer(id, who, createExtrasDeps(supabase)))
}

export async function saveGrowSettings(settings: unknown): Promise<ServiceResult> {
  return signedIn("offer", (who, supabase) => updateSettings(settings, who, createExtrasDeps(supabase)))
}
