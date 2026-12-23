import { NextResponse, type NextRequest } from "next/server"

import { createFinancePocketClient } from "@/lib/finance-pocket/client"
import { syncFinancePocket } from "@/lib/finance-pocket/sync"
import { secretsMatch } from "@/lib/shopee/secret-compare"
import { createServiceClient } from "@/lib/supabase/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const NO_STORE = { "cache-control": "no-store" }

const failed = (error: string, status: number) => NextResponse.json({ error }, { status, headers: NO_STORE })
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Unknown error")

/** Reads the finance team's Restock pocket once, called by pg_cron. */
export async function POST(request: NextRequest) {
  const secret = process.env.FINANCE_POCKET_SYNC_SECRET
  if (!secret) {
    console.error("Finance pocket: FINANCE_POCKET_SYNC_SECRET is not set")
    return failed("server_misconfigured", 500)
  }
  if (!secretsMatch(request.headers.get("x-finance-pocket-sync-secret"), secret)) return failed("unauthorized", 401)

  let deps: Parameters<typeof syncFinancePocket>[0]
  try {
    deps = { db: createServiceClient(), client: createFinancePocketClient(process.env), now: () => new Date() }
  } catch (error) {
    console.error(`Finance pocket: ${messageOf(error)}`)
    return failed("server_misconfigured", 500)
  }

  try {
    return NextResponse.json(await syncFinancePocket(deps), { headers: NO_STORE })
  } catch (error) {
    console.error(`Finance pocket sync failed: ${messageOf(error)}`)
    return failed("sync_failed", 500)
  }
}
