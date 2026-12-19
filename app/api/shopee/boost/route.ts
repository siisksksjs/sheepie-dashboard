import { NextResponse, type NextRequest } from "next/server"

import { createBoostDeps } from "@/lib/shopee/boost/deps"
import { runBoost } from "@/lib/shopee/boost/run"
import { secretsMatch } from "@/lib/shopee/secret-compare"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
/** A run may wait up to 2 minutes for a boost to end. */
export const maxDuration = 300

const NO_STORE = { "cache-control": "no-store" }

/** The hourly boost of the single listings, called by pg_cron. Never refreshes tokens. */
export async function POST(request: NextRequest) {
  const secret = process.env.SHOPEE_SYNC_SECRET
  if (!secret) {
    console.error("Shopee boost: SHOPEE_SYNC_SECRET is not set")
    return NextResponse.json({ error: "server_misconfigured" }, { status: 500, headers: NO_STORE })
  }
  if (!secretsMatch(request.headers.get("x-shopee-sync-secret"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE })
  }
  try {
    return NextResponse.json(await runBoost(createBoostDeps()), { headers: NO_STORE })
  } catch (error) {
    console.error(`Shopee boost failed: ${error instanceof Error ? error.message : "Unknown error"}`)
    return NextResponse.json({ error: "run_failed" }, { status: 500, headers: NO_STORE })
  }
}
