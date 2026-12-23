import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  syncTracking: vi.fn(),
  createServerClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
}))
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }))
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock("@/lib/forwarder-tracking/sync", () => ({ syncTracking: mocks.syncTracking }))

const { POST } = await import("@/app/api/forwarder-tracking/sync/route")
const { updateSession } = await import("@/lib/supabase/middleware")

const SECRET = "pocket_secret_value"
const URL = "https://dashboard.sheepiesleep.com/api/forwarder-tracking/sync"
const post = (secret: string | null = SECRET) =>
  POST(new NextRequest(URL, { method: "POST", headers: secret === null ? {} : { "x-finance-pocket-sync-secret": secret } }))

beforeEach(() => {
  vi.stubEnv("FINANCE_POCKET_SYNC_SECRET", SECRET)
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.createServiceClient.mockReturnValue("db")
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status)
  expect(await response.json()).toEqual({ error })
  expect(response.headers.get("cache-control")).toBe("no-store")
}

describe("POST /api/forwarder-tracking/sync", () => {
  it.each([["wrong", "nope"], ["missing", null], ["empty", ""]])("refuses a %s secret and reads nothing", async (_, secret) => {
    await expectError(await post(secret), 401, "unauthorized")
    expect(mocks.syncTracking).not.toHaveBeenCalled()
  })

  it("says the server is misconfigured without its secret or its database key", async () => {
    vi.stubEnv("FINANCE_POCKET_SYNC_SECRET", "")
    await expectError(await post(""), 500, "server_misconfigured")
    vi.stubEnv("FINANCE_POCKET_SYNC_SECRET", SECRET)
    mocks.createServiceClient.mockImplementation(() => { throw new Error("X is not set") })
    await expectError(await post(), 500, "server_misconfigured")
    expect(mocks.syncTracking).not.toHaveBeenCalled()
  })

  it("reads every receipt and answers with the counts, uncached", async () => {
    mocks.syncTracking.mockResolvedValue({ read: 2, failed: 1 })
    const response = await post()
    expect([response.status, await response.json()]).toEqual([200, { read: 2, failed: 1 }])
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(mocks.syncTracking).toHaveBeenCalledExactlyOnceWith({ db: "db", read: expect.any(Function), now: expect.any(Function) })
  })

  it("answers 500 without details when something breaks", async () => {
    mocks.syncTracking.mockRejectedValue(new Error("no table"))
    await expectError(await post(), 500, "sync_failed")
    expect(console.error).toHaveBeenCalledWith("Forwarder tracking failed: no table")
  })
})

describe("updateSession", () => {
  it("lets the scheduler through without a session, to this route only", async () => {
    expect((await updateSession(new NextRequest(URL))).headers.get("location")).toBeNull()
    expect(mocks.createServerClient).not.toHaveBeenCalled()
    mocks.createServerClient.mockReturnValue({ auth: { getUser: async () => ({ data: { user: null } }) } })
    expect((await updateSession(new NextRequest(`${URL}/x`))).headers.get("location")).toBe("https://dashboard.sheepiesleep.com/login")
  })
})
