import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ createFlashDeps: vi.fn(), runFlashSales: vi.fn() }))
vi.mock("@/lib/shopee/flash-sales/deps", () => ({ createFlashDeps: mocks.createFlashDeps }))
vi.mock("@/lib/shopee/flash-sales/run", () => ({ runFlashSales: mocks.runFlashSales }))

const { POST, maxDuration } = await import("@/app/api/shopee/flash-sales/route")

const SECRET = "sync_secret_value"
const post = (secret: string | null = SECRET) =>
  POST(
    new NextRequest("https://dashboard.sheepiesleep.com/api/shopee/flash-sales", {
      method: "POST",
      body: "{}",
      headers: secret === null ? {} : { "x-shopee-sync-secret": secret },
    })
  )

beforeEach(() => {
  vi.stubEnv("SHOPEE_SYNC_SECRET", SECRET)
  vi.spyOn(console, "error").mockImplementation(() => {})
  mocks.createFlashDeps.mockReturnValue({ tag: "deps" })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe("POST /api/shopee/flash-sales", () => {
  it.each([["wrong", "nope"], ["missing", null]])("refuses a %s secret and books nothing", async (_label, secret) => {
    expect((await post(secret)).status).toBe(401)
    expect(mocks.runFlashSales).not.toHaveBeenCalled()
  })

  it("runs the hourly booking and says what it did", async () => {
    mocks.runFlashSales.mockResolvedValue({ status: "ok", booked: 3, rebooked: 0, switchedOff: 0 })
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok", booked: 3, rebooked: 0, switchedOff: 0 })
    expect(mocks.runFlashSales).toHaveBeenCalledWith({ tag: "deps" })
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("answers 500 when the run itself breaks", async () => {
    mocks.runFlashSales.mockRejectedValue(new Error("database down"))
    expect((await post()).status).toBe(500)
  })

  it("has time for a slow Shopee", () => {
    expect(maxDuration).toBe(300)
  })
})
