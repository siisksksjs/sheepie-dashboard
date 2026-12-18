"use server"

import { createBundleDeps } from "@/lib/shopee/bundles/deps"
import { approveBundle, stopSavedBundle } from "@/lib/shopee/bundles/service"
import type { ServiceResult } from "@/lib/shopee/extras/service"
import { signedIn } from "@/lib/shopee/extras/signed-in"

export async function approveBundleDraft(draft: unknown): Promise<ServiceResult> {
  return signedIn("bundle", (who, supabase) => approveBundle(draft, who, createBundleDeps(supabase)))
}

export async function stopBundle(id: unknown): Promise<ServiceResult> {
  return signedIn("bundle", (who, supabase) => stopSavedBundle(id, who, createBundleDeps(supabase)))
}
