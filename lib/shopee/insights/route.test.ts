import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createInsightJobDeps: vi.fn(),
  runInsightJob: vi.fn(),
  createServiceClient: vi.fn(),
  sendPaceAlerts: vi.fn(),
  sendMorningDigest: vi.fn(),
}))
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock("@/lib/grow/alerts", () => ({
  sendPaceAlerts: mocks.sendPaceAlerts,
  sendMorningDigest: mocks.sendMorningDigest,
}))
vi.mock("@/lib/shopee/insights/deps", () => ({ createInsightJobDeps: mocks.createInsightJobDeps }))
vi.mock("@/lib/shopee/insights/run", () => ({ runInsightJob: mocks.runInsightJob }))

const { POST, maxDuration } = await import("@/app/api/shopee/insights/route")

const SECRET = "sync_secret_value"

function post(body: string, secret: string | null = SECRET) {
  return POST(
    new NextRequest("https://dashboard.sheepiesleep.com/api/shopee/insights", {
      method: "POST",
      body,
      headers: secret === null ? {} : { "x-shopee-sync-secret": secret },
    })
  )
}

beforeEach(() => {
  vi.stubEnv("SHOPEE_SYNC_SECRET", SECRET)
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.createInsightJobDeps.mockReturnValue({ tag: "deps" })
  mocks.createServiceClient.mockReturnValue({ tag: "supabase" })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe("POST /api/shopee/insights", () => {
  it.each([["wrong", "nope"], ["missing", null]])("refuses a %s secret and runs nothing", async (_label, secret) => {
    const response = await post('{"job":"daily"}', secret)
    expect(response.status).toBe(401)
    expect(mocks.runInsightJob).not.toHaveBeenCalled()
  })

  it("says the server is misconfigured without a secret set", async () => {
    vi.stubEnv("SHOPEE_SYNC_SECRET", "")
    expect((await post('{"job":"daily"}')).status).toBe(500)
    expect(mocks.runInsightJob).not.toHaveBeenCalled()
  })

  it.each(['{"job":"everything"}', "{}", "null", "not json", ""])("refuses the body %s", async (body) => {
    expect((await post(body)).status).toBe(400)
    expect(mocks.runInsightJob).not.toHaveBeenCalled()
  })

  it("runs the job and returns its result uncached", async () => {
    const result = { job: "daily", parts: [{ part: "ads", status: "ok" }] }
    mocks.runInsightJob.mockResolvedValue(result)
    const response = await post('{"job":"daily"}')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(result)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(mocks.runInsightJob).toHaveBeenCalledWith("daily", { tag: "deps" })
  })

  it("answers 500 without details when something breaks", async () => {
    mocks.runInsightJob.mockRejectedValue(new Error(`store broke near ${SECRET}`))
    const response = await post('{"job":"weekly"}')
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain(SECRET)
  })

  const hourly = (status: string) => ({ job: "ads_hourly", parts: [{ part: "ads_hourly", status }] })

  it("checks the pace after a good hourly read, and an email problem does not fail it", async () => {
    mocks.runInsightJob.mockResolvedValue(hourly("ok"))
    mocks.sendPaceAlerts.mockRejectedValue(new Error("Resend failed"))
    const response = await post('{"job":"ads_hourly"}')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(hourly("ok"))
    expect(mocks.sendPaceAlerts).toHaveBeenCalledWith(expect.objectContaining({ supabase: { tag: "supabase" } }))
  })

  it.each([["ads_hourly", hourly("failed")], ["ads_hourly", hourly("skipped")], ["daily", { job: "daily", parts: [{ part: "ads", status: "ok" }] }]])(
    "sends no pace alert after %s %j",
    async (job, result) => {
      mocks.runInsightJob.mockResolvedValue(result)
      await post(JSON.stringify({ job }))
      expect(mocks.sendPaceAlerts).not.toHaveBeenCalled()
    }
  )

  it("sends the digest without reading Shopee", async () => {
    mocks.sendMorningDigest.mockResolvedValue({ sent: true, items: 2 })
    const response = await post('{"job":"digest"}')
    expect(await response.json()).toEqual({ job: "digest", sent: true, items: 2 })
    expect(mocks.createInsightJobDeps).not.toHaveBeenCalled()
  })

  it("may run for 5 minutes", () => {
    expect(maxDuration).toBe(300)
  })
})
