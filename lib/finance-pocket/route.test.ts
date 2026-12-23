import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  createFinancePocketClient: vi.fn(),
  syncFinancePocket: vi.fn(),
  createServerClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
}))
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }))
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock("@/lib/finance-pocket/client", () => ({ createFinancePocketClient: mocks.createFinancePocketClient }))
vi.mock("@/lib/finance-pocket/sync", () => ({ syncFinancePocket: mocks.syncFinancePocket }))

const { POST } = await import("@/app/api/finance-pocket/sync/route")
const { updateSession } = await import("@/lib/supabase/middleware")

const SECRET = "pocket_secret_value"
const URL = "https://dashboard.sheepiesleep.com/api/finance-pocket/sync"
const post = (secret: string | null = SECRET) =>
  POST(new NextRequest(URL, { method: "POST", headers: secret === null ? {} : { "x-finance-pocket-sync-secret": secret } }))

beforeEach(() => {
  vi.stubEnv("FINANCE_POCKET_SYNC_SECRET", SECRET)
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.createServiceClient.mockReturnValue("db")
  mocks.createFinancePocketClient.mockReturnValue("client")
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

describe("POST /api/finance-pocket/sync", () => {
  it.each([["wrong", "nope"], ["missing", null], ["empty", ""]])("refuses a %s secret and reads nothing", async (_, secret) => {
    await expectError(await post(secret), 401, "unauthorized")
    expect(mocks.createFinancePocketClient).not.toHaveBeenCalled()
    expect(mocks.syncFinancePocket).not.toHaveBeenCalled()
  })

  it("says the server is misconfigured without its secret", async () => {
    vi.stubEnv("FINANCE_POCKET_SYNC_SECRET", "")
    await expectError(await post(""), 500, "server_misconfigured")
  })

  it.each(["createFinancePocketClient", "createServiceClient"] as const)("says so too when %s misses a variable", async (name) => {
    mocks[name].mockImplementation(() => { throw new Error("X is not set") })
    await expectError(await post(), 500, "server_misconfigured")
    expect(console.error).toHaveBeenCalledWith("Finance pocket: X is not set")
    expect(mocks.syncFinancePocket).not.toHaveBeenCalled()
  })

  it("syncs and returns the number of matches uncached", async () => {
    mocks.syncFinancePocket.mockResolvedValue({ matched: 2 })
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ matched: 2 })
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(mocks.syncFinancePocket).toHaveBeenCalledWith({ db: "db", client: "client", now: expect.any(Function) })
  })

  it("answers 500 without details when something breaks", async () => {
    mocks.syncFinancePocket.mockRejectedValue(new Error("The finance pocket needs a new key"))
    await expectError(await post(), 500, "sync_failed")
    expect(console.error).toHaveBeenCalledWith("Finance pocket sync failed: The finance pocket needs a new key")
  })
})

describe("updateSession", () => {
  it("lets the scheduler through without a session: the route checks its own secret", async () => {
    const response = await updateSession(new NextRequest(URL))
    expect(response.headers.get("location")).toBeNull()
    expect(mocks.createServerClient).not.toHaveBeenCalled()
  })

  it.each(["/api/finance-pocket", "/api/finance-pocket/sync/x"])("keeps %s behind sign-in", async (path) => {
    mocks.createServerClient.mockReturnValue({ auth: { getUser: async () => ({ data: { user: null } }) } })
    const response = await updateSession(new NextRequest(`https://dashboard.sheepiesleep.com${path}`))
    expect(response.headers.get("location")).toBe("https://dashboard.sheepiesleep.com/login")
  })
})
