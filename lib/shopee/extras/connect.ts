import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { ShopeeAuth } from "../client"
import { createShopeeClientFromEnv } from "../deps"
import { createShopeeStore } from "../store"

/** A call that hangs must leave time to clean up before the page's limit. */
const CALL_TIMEOUT_MS = 10_000
/** All calls of one offer must fit in what is left of the token. */
const TOKEN_MARGIN_MS = 90_000

/** Shopee with the saved token, or null while that is not usable. It never refreshes the token. */
export async function connectShopee(
  service: SupabaseClient
): Promise<{ shopee: ReturnType<typeof createShopeeClientFromEnv>; auth: ShopeeAuth } | null> {
  const connection = await createShopeeStore(service).getConnection()
  if (!connection?.shopId || !connection.accessToken || !connection.accessExpiresAt) return null
  if (connection.accessExpiresAt.getTime() - Date.now() < TOKEN_MARGIN_MS) return null
  return {
    shopee: createShopeeClientFromEnv((input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) })),
    auth: { shopId: connection.shopId, accessToken: connection.accessToken },
  }
}
