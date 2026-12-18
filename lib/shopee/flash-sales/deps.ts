import "server-only"

import { loadOffers } from "@/lib/grow/offers-query"
import { createServiceClient } from "@/lib/supabase/service"
import { connectShopee } from "../extras/connect"
import { createInsightsClient } from "../insights/client"
import { createFlashClient } from "./client"
import type { FlashDeps } from "./run"
import { createFlashStore } from "./store"

/** Production wiring for the hourly run and the switch. It never refreshes the Shopee token. */
export function createFlashDeps(): FlashDeps {
  const service = createServiceClient()
  const now = () => new Date()
  return {
    store: createFlashStore(service),
    now,
    models: async () => (await loadOffers(service, now())).models,
    connect: async () => {
      const connected = await connectShopee(service)
      if (!connected) return null
      // Read-only: prices and discounts. Only the flash sale client may change anything.
      const insights = createInsightsClient(connected.shopee, connected.auth)
      return {
        flash: createFlashClient(connected.shopee, connected.auth),
        prices: (itemIds) => insights.listModelPrices(itemIds),
        discounts: () => insights.listDiscounts(now()),
      }
    },
  }
}
