import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { loadExtras } from "@/lib/grow/extras-query"
import { createServiceClient } from "@/lib/supabase/service"
import { createShopeeClientFromEnv } from "../deps"
import { createShopeeStore } from "../store"
import { createExtrasClient } from "./client"
import type { ServiceDeps } from "./service"
import { createExtrasStore } from "./store"

/** A call that hangs must leave time to clean up before the page's limit. */
const CALL_TIMEOUT_MS = 10_000
/** All calls of one offer must fit in what is left of the token. */
const TOKEN_MARGIN_MS = 90_000

/** Production wiring. `supabase` is the signed-in user's client. It never refreshes the Shopee token. */
export function createExtrasDeps(supabase: SupabaseClient): ServiceDeps {
  const service = createServiceClient()
  const now = () => new Date()
  return {
    store: createExtrasStore(service),
    load: () => loadExtras(supabase, now()),
    now,
    connect: async () => {
      const connection = await createShopeeStore(service).getConnection()
      if (!connection?.shopId || !connection.accessToken || !connection.accessExpiresAt) return null
      if (connection.accessExpiresAt.getTime() - Date.now() < TOKEN_MARGIN_MS) return null
      const shopee = createShopeeClientFromEnv((input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }))
      return createExtrasClient(shopee, { shopId: connection.shopId, accessToken: connection.accessToken })
    },
  }
}
