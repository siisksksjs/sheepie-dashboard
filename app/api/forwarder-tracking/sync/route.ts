import { NextResponse, type NextRequest } from "next/server"

import { readTracking } from "@/lib/forwarder-tracking/client"
import { syncTracking } from "@/lib/forwarder-tracking/sync"
import { secretsMatch } from "@/lib/shopee/secret-compare"
import { createServiceClient } from "@/lib/supabase/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const NO_STORE = { "cache-control": "no-store" }

const failed = (error: string, status: number) => NextResponse.json({ error }, { status, headers: NO_STORE })
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Unknown error")

/** Reads the forwarder's public tracking once, called by pg_cron. It has the secret of the finance job: one to enter, not two. */
export async function POST(request: NextRequest) {
  const secret = process.env.FINANCE_POCKET_SYNC_SECRET
  if (!secret) {
    console.error("Forwarder tracking: FINANCE_POCKET_SYNC_SECRET is not set")
    return failed("server_misconfigured", 500)
  }
  if (!secretsMatch(request.headers.get("x-finance-pocket-sync-secret"), secret)) return failed("unauthorized", 401)

  let db: ReturnType<typeof createServiceClient>
  try {
    db = createServiceClient()
  } catch (error) {
    console.error(`Forwarder tracking: ${messageOf(error)}`)
    return failed("server_misconfigured", 500)
  }

  try {
    return NextResponse.json(await syncTracking({ db, read: readTracking, now: () => new Date() }), { headers: NO_STORE })
  } catch (error) {
    console.error(`Forwarder tracking failed: ${messageOf(error)}`)
    return failed("sync_failed", 500)
  }
}
