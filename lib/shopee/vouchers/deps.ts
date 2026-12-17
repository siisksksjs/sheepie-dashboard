import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { loadExtras } from "@/lib/grow/extras-query"
import { createServiceClient } from "@/lib/supabase/service"
import { connectShopee } from "../extras/connect"
import { createVoucherClient } from "./client"
import type { VoucherDeps } from "./service"
import { createVoucherStore } from "./store"

/** Production wiring. `supabase` is the signed-in user's client. */
export function createVoucherDeps(supabase: SupabaseClient): VoucherDeps {
  const service = createServiceClient()
  const now = () => new Date()
  return {
    store: createVoucherStore(service),
    load: async () => (await loadExtras(supabase, now())).catalog,
    now,
    connect: async () => {
      const connected = await connectShopee(service)
      return connected && createVoucherClient(connected.shopee, connected.auth)
    },
  }
}
