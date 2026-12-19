import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ createBoostDeps: vi.fn(), runBoost: vi.fn() }))
vi.mock("@/lib/shopee/boost/deps", () => ({ createBoostDeps: mocks.createBoostDeps }))
vi.mock("@/lib/shopee/boost/run", () => ({ runBoost: mocks.runBoost }))

const { POST, maxDuration } = await import("@/app/api/shopee/boost/route")

const SECRET = "sync_secret_value"
const post = (secret: string | null = SECRET) =>
  POST(
    new NextRequest("https://dashboard.sheepiesleep.com/api/shopee/boost", {
      method: "POST",
      body: "{}",
      headers: secret === null ? {} : { "x-shopee-sync-secret": secret },
    })
  )

beforeEach(() => {
  vi.stubEnv("SHOPEE_SYNC_SECRET", SECRET)
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.createBoostDeps.mockReturnValue({ tag: "deps" })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe("POST /api/shopee/boost", () => {
  it.each([["wrong", "nope"], ["missing", null]])("refuses a %s secret and boosts nothing", async (_label, secret) => {
    expect((await post(secret)).status).toBe(401)
    expect(mocks.runBoost).not.toHaveBeenCalled()
  })

  it("runs the hourly boost and says what it did", async () => {
    mocks.runBoost.mockResolvedValue({ status: "ok", boosted: [1], refused: [], message: null })
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok", boosted: [1], refused: [], message: null })
    expect(mocks.runBoost).toHaveBeenCalledWith({ tag: "deps" })
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("answers 500 when the run itself breaks", async () => {
    mocks.runBoost.mockRejectedValue(new Error("database down"))
    expect((await post()).status).toBe(500)
  })

  it("has time to wait for a boost to end", () => {
    expect(maxDuration).toBe(300)
  })
})
