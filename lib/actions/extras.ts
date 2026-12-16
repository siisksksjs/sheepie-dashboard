"use server"

import { revalidatePath } from "next/cache"

import { createExtrasDeps } from "@/lib/shopee/extras/deps"
import { approveOffer, stopSavedOffer, updateSettings, type ServiceDeps, type ServiceResult } from "@/lib/shopee/extras/service"
import { createClient } from "@/lib/supabase/server"

/** Runs `work` for a signed-in user and keeps technical errors off the screen. */
async function signedIn(work: (who: string, deps: ServiceDeps) => Promise<ServiceResult>): Promise<ServiceResult> {
  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) return { success: false, error: "Sign in again to continue." }
  try {
    return await work(user.email ?? "Unknown user", createExtrasDeps(supabase))
  } catch (problem) {
    console.error("Checkout extras failed:", problem instanceof Error ? problem.message : "unknown error")
    return { success: false, error: "Something went wrong here. Look at the offer in the list before you try again." }
  } finally {
    revalidatePath("/grow")
  }
}

export async function approveExtras(draft: unknown): Promise<ServiceResult> {
  return signedIn((who, deps) => approveOffer(draft, who, deps))
}

export async function stopExtras(id: unknown): Promise<ServiceResult> {
  return signedIn((who, deps) => stopSavedOffer(id, who, deps))
}

export async function saveGrowSettings(settings: unknown): Promise<ServiceResult> {
  return signedIn((who, deps) => updateSettings(settings, who, deps))
}
