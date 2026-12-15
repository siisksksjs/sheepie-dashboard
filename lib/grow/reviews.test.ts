import { describe, expect, it } from "vitest"

import { reviewTopics } from "./reviews"

describe("reviewTopics", () => {
  it("finds topics in Indonesian reviews", () => {
    expect(reviewTopics("Bahannya lembut, pengiriman cepat")).toEqual(["comfort", "delivery", "material"])
    expect(reviewTopics("MASIH BERISIK, dan agak bau")).toEqual(["noise", "smell"])
  })

  it("does not read 'pasti' as a fit comment", () => {
    expect(reviewTopics("pasti beli lagi")).toEqual([])
    expect(reviewTopics("ukurannya pas")).toEqual(["size"])
  })

  it("has no topics for a review without text", () => {
    expect(reviewTopics(null)).toEqual([])
  })
})
