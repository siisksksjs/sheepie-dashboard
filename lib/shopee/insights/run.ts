import { jakartaDate } from "@/lib/grow/dates"
import type { ShopeeAuth } from "../client"
import type { ShopeeConnection } from "../store"
import type { InsightsClient } from "./client"
import { dailyParts, hourlyAds, weeklyKeywords, type Part } from "./parts"
import type { InsightsStore } from "./store"

export type InsightJob = "ads_hourly" | "daily" | "weekly"
export type PartStatus = "ok" | "failed" | "skipped" | "already_done"
export type JobResult = { job: InsightJob; parts: { part: string; status: PartStatus; message?: string }[] }

/** The route may run for 300 seconds; no new work starts after this. */
const WORK_MS = 240_000
const TOKEN_MARGIN_MS = 60_000
const MAX_MESSAGE = 300

const JOB_PARTS: Record<InsightJob, { name: string; run: Part }[]> = {
  ads_hourly: [{ name: "ads_hourly", run: hourlyAds }],
  daily: dailyParts,
  weekly: [{ name: "keywords", run: weeklyKeywords }],
}

/** Error text that is safe to store: no request address, no token. */
function safeMessage(error: unknown, accessToken: string): string {
  const message = error instanceof Error ? error.message : "Unknown error"
  return message.replace(/https?:\/\/\S+/g, "[address]").replaceAll(accessToken, "[token]").slice(0, MAX_MESSAGE)
}

/**
 * Runs one insights job. Never refreshes the Shopee token: only the 15-minute
 * order sync may, so an expired token skips the job until the next run.
 */
export async function runInsightJob(
  job: InsightJob,
  deps: {
    connection: () => Promise<ShopeeConnection | null>
    makeClient: (auth: ShopeeAuth) => InsightsClient
    store: InsightsStore
    now: () => Date
    buyerSecret: string | undefined
  }
): Promise<JobResult> {
  const { store, now } = deps
  const startedAt = now().getTime()
  const runDate = jakartaDate(now())
  const parts: JobResult["parts"] = []

  const conn = await deps.connection()
  let blocked: string | null = null
  if (!conn?.shopId || !conn.accessToken) blocked = "Shopee is not connected"
  else if ((conn.accessExpiresAt?.getTime() ?? 0) - startedAt < TOKEN_MARGIN_MS) blocked = "Shopee access token has expired"

  if (blocked || !conn?.shopId || !conn.accessToken) {
    for (const { name } of JOB_PARTS[job]) {
      if (job === "daily" && (await store.partIsDone(name, runDate))) {
        parts.push({ part: name, status: "already_done" })
        continue
      }
      const id = await store.startRun(job, name, runDate)
      const message = blocked ?? "Shopee is not connected"
      await store.finishRun(id, { status: "skipped", message })
      parts.push({ part: name, status: "skipped", message })
    }
    return { job, parts }
  }

  const { accessToken } = conn
  const client = deps.makeClient({ shopId: conn.shopId, accessToken })
  const timeLeft = () => now().getTime() - startedAt < WORK_MS

  for (const { name, run } of JOB_PARTS[job]) {
    // The daily job runs again at 06:30 and 07:30 for whatever is unfinished.
    if (job === "daily" && (await store.partIsDone(name, runDate))) {
      parts.push({ part: name, status: "already_done" })
      continue
    }
    const id = await store.startRun(job, name, runDate)
    let cursor: unknown
    const progress = (next: unknown) => {
      cursor = next
    }
    try {
      await run({ client, store, now, timeLeft, buyerSecret: deps.buyerSecret, progress })
      await store.finishRun(id, { status: "ok", cursor })
      parts.push({ part: name, status: "ok" })
    } catch (error) {
      const message = safeMessage(error, accessToken)
      await store.finishRun(id, { status: "failed", message, cursor })
      parts.push({ part: name, status: "failed", message })
    }
  }
  return { job, parts }
}
