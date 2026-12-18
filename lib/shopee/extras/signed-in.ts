import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"

import { createClient } from "@/lib/supabase/server"
import type { OfferKind } from "../problems"
import type { ServiceResult } from "./service"

/** Runs `work` for a signed-in user and keeps technical errors off the screen. */
export async function signedIn(
  what: OfferKind,
  work: (who: string, supabase: SupabaseClient) => Promise<ServiceResult>
): Promise<ServiceResult> {
  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) return { success: false, error: "Sign in again to continue." }
  try {
    return await work(user.email ?? "Unknown user", supabase)
  } catch (problem) {
    console.error(`Grow ${what} failed:`, problem instanceof Error ? problem.message : "unknown error")
    return { success: false, error: `Something went wrong here. Look at the ${what} in the list before you try again.` }
  } finally {
    revalidatePath("/grow")
  }
}
