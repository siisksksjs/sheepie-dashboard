import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { loadExtras } from "@/lib/grow/extras-query"
import { createServiceClient } from "@/lib/supabase/service"
import { connectShopee } from "../extras/connect"
import { createBundleClient } from "./client"
import type { BundleDeps } from "./service"
import { createBundleStore } from "./store"

/** Production wiring. `supabase` is the signed-in user's client. */
export function createBundleDeps(supabase: SupabaseClient): BundleDeps {
  const service = createServiceClient()
  const now = () => new Date()
  return {
    store: createBundleStore(service),
    load: () => loadExtras(supabase, now()),
    now,
    connect: async () => {
      const connected = await connectShopee(service)
      return connected && createBundleClient(connected.shopee, connected.auth)
    },
  }
}
