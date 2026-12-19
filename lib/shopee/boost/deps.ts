import "server-only"

import { createServiceClient } from "@/lib/supabase/service"
import { connectShopee } from "../extras/connect"
import { createBoostClient } from "./client"
import type { BoostDeps } from "./run"
import { createBoostStore } from "./store"

/** Production wiring for the hourly run and the switch. It never refreshes the Shopee token. */
export function createBoostDeps(): BoostDeps {
  const service = createServiceClient()
  return {
    store: createBoostStore(service),
    now: () => new Date(),
    connect: async () => {
      const connected = await connectShopee(service)
      return connected ? createBoostClient(connected.shopee, connected.auth) : null
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}
