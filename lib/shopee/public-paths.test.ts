import { describe, expect, it } from "vitest"

import { isPublicShopeeApiPath } from "./public-paths"

describe("isPublicShopeeApiPath", () => {
  it.each(["/api/shopee/push", "/api/shopee/sync", "/api/shopee/token", "/api/shopee/insights", "/api/shopee/flash-sales", "/api/shopee/boost"])(
    "lets %s through without a session: the route checks its own secret",
    (path) => expect(isPublicShopeeApiPath(path)).toBe(true)
  )

  it.each(["/api/shopee/connect", "/api/shopee/boost/x", "/grow"])("keeps %s behind sign-in", (path) => expect(isPublicShopeeApiPath(path)).toBe(false))
})
