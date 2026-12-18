import { NextResponse, type NextRequest } from "next/server"

import { createFlashDeps } from "@/lib/shopee/flash-sales/deps"
import { runFlashSales } from "@/lib/shopee/flash-sales/run"
import { secretsMatch } from "@/lib/shopee/secret-compare"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
/** Booking a day and a half of slots takes a few dozen calls to Shopee. */
export const maxDuration = 300

const NO_STORE = { "cache-control": "no-store" }

/** The hourly flash sale booking, called by pg_cron. Never refreshes tokens. */
export async function POST(request: NextRequest) {
  const secret = process.env.SHOPEE_SYNC_SECRET
  if (!secret) {
    console.error("Shopee flash sales: SHOPEE_SYNC_SECRET is not set")
    return NextResponse.json({ error: "server_misconfigured" }, { status: 500, headers: NO_STORE })
  }
  if (!secretsMatch(request.headers.get("x-shopee-sync-secret"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE })
  }
  try {
    return NextResponse.json(await runFlashSales(createFlashDeps()), { headers: NO_STORE })
  } catch (error) {
    console.error(`Shopee flash sales failed: ${error instanceof Error ? error.message : "Unknown error"}`)
    return NextResponse.json({ error: "run_failed" }, { status: 500, headers: NO_STORE })
  }
}
