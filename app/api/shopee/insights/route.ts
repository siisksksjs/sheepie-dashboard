import { NextResponse, type NextRequest } from "next/server"

import { sendMorningDigest, sendPaceAlerts, sendUnclearOffers } from "@/lib/grow/alerts"
import { sendSafely } from "@/lib/shopee/alerts"
import { createInsightJobDeps } from "@/lib/shopee/insights/deps"
import { runInsightJob, type InsightJob } from "@/lib/shopee/insights/run"
import { secretsMatch } from "@/lib/shopee/secret-compare"
import { createServiceClient } from "@/lib/supabase/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
/** The first daily run reads about six months of ads. */
export const maxDuration = 300

const NO_STORE = { "cache-control": "no-store" }
const JOBS: readonly string[] = ["ads_hourly", "daily", "weekly", "digest"] satisfies (InsightJob | "digest")[]

/** Read-only Shopee collection and its emails, called by pg_cron. Never refreshes tokens. */
export async function POST(request: NextRequest) {
  const secret = process.env.SHOPEE_SYNC_SECRET
  if (!secret) {
    console.error("Shopee insights: SHOPEE_SYNC_SECRET is not set")
    return NextResponse.json({ error: "server_misconfigured" }, { status: 500, headers: NO_STORE })
  }
  if (!secretsMatch(request.headers.get("x-shopee-sync-secret"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE })
  }

  const body: unknown = await request.json().catch(() => null)
  const job = (body as { job?: unknown } | null)?.job
  if (typeof job !== "string" || !JOBS.includes(job)) {
    return NextResponse.json({ error: "unknown_job" }, { status: 400, headers: NO_STORE })
  }

  try {
    const alertDeps = { supabase: createServiceClient(), now: () => new Date() }
    if (job === "digest") {
      return NextResponse.json({ job, ...(await sendMorningDigest(alertDeps)) }, { headers: NO_STORE })
    }
    // First, because Shopee being down is when an offer gets stuck halfway.
    if (job === "ads_hourly") await sendSafely("Unclear offer alert failed", () => sendUnclearOffers(alertDeps))
    const result = await runInsightJob(job as InsightJob, createInsightJobDeps())
    if (job === "ads_hourly" && result.parts.every((part) => part.status === "ok")) {
      await sendSafely("Shopee pace alert failed", () => sendPaceAlerts(alertDeps))
    }
    return NextResponse.json(result, { headers: NO_STORE })
  } catch (error) {
    console.error(`Shopee insights ${job} failed: ${error instanceof Error ? error.message : "Unknown error"}`)
    return NextResponse.json({ error: "job_failed" }, { status: 500, headers: NO_STORE })
  }
}
