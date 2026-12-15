import "server-only"

import { createServiceClient } from "@/lib/supabase/service"
import { createShopeeClientFromEnv } from "../deps"
import { createShopeeStore } from "../store"
import { createInsightsClient } from "./client"
import type { runInsightJob } from "./run"
import { createInsightsStore } from "./store"

/** Production wiring for the insights jobs. It has no way to refresh the Shopee token. */
export function createInsightJobDeps(): Parameters<typeof runInsightJob>[1] {
  const shopee = createShopeeClientFromEnv()
  const supabase = createServiceClient()
  return {
    connection: () => createShopeeStore(supabase).getConnection(),
    makeClient: (auth) => createInsightsClient(shopee, auth),
    store: createInsightsStore(supabase),
    now: () => new Date(),
    buyerSecret: process.env.SHOPEE_BUYER_HASH_SECRET,
  }
}
