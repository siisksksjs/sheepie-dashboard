import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { loadExtras } from "@/lib/grow/extras-query"
import { createServiceClient } from "@/lib/supabase/service"
import { createExtrasClient } from "./client"
import { connectShopee } from "./connect"
import type { ServiceDeps } from "./service"
import { createExtrasStore } from "./store"

/** Production wiring. `supabase` is the signed-in user's client. */
export function createExtrasDeps(supabase: SupabaseClient): ServiceDeps {
  const service = createServiceClient()
  const now = () => new Date()
  return {
    store: createExtrasStore(service),
    load: () => loadExtras(supabase, now()),
    now,
    connect: async () => {
      const connected = await connectShopee(service)
      return connected && createExtrasClient(connected.shopee, connected.auth)
    },
  }
}
