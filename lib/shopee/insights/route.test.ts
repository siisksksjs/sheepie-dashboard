import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ createInsightJobDeps: vi.fn(), runInsightJob: vi.fn() }))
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

  it("may run for 5 minutes", () => {
    expect(maxDuration).toBe(300)
  })
})
