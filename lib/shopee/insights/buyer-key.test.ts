import { describe, expect, it } from "vitest"

import { buyerKey } from "./buyer-key"

const SECRET = "0123456789abcdef0123456789abcdef"

describe("buyerKey", () => {
  it("gives the same buyer the same 64-character code", () => {
    expect(buyerKey(123, SECRET)).toBe(buyerKey(123, SECRET))
    expect(buyerKey(123, SECRET)).toMatch(/^[0-9a-f]{64}$/)
  })

  it("gives different buyers, and different secrets, different codes", () => {
    expect(buyerKey(124, SECRET)).not.toBe(buyerKey(123, SECRET))
    expect(buyerKey(123, `${SECRET}x`)).not.toBe(buyerKey(123, SECRET))
  })

  it("refuses a short secret", () => {
    expect(() => buyerKey(123, "0123456789")).toThrow(/at least 32 characters/)
  })
})
