import { describe, expect, it } from "vitest"

import { rowForListing, rowForSku } from "./products"

const bundles = new Set(["DeepSleep-Kit", "Night-Comfort-Kit"])

describe("rowForSku", () => {
  it("joins colours into one product", () => {
    expect(rowForSku("Lumi-001", bundles)).toBe("lumi")
    expect(rowForSku("Lumi-002", bundles)).toBe("lumi")
    expect(rowForSku("Calmi-002", bundles)).toBe("calmi")
  })

  it("keeps the pillow case apart from the pillow", () => {
    expect(rowForSku("Cervi-001", bundles)).toBe("cervi")
    expect(rowForSku("Cervi-002", bundles)).toBe("cervi_case")
  })

  it("puts kits in kits and anything new in other", () => {
    expect(rowForSku("DeepSleep-Kit", bundles)).toBe("kits")
    expect(rowForSku("Cozy-001", bundles)).toBe("other")
  })
})

describe("rowForListing", () => {
  it("gives a listing that also sells kits to its main product", () => {
    expect(rowForListing(["DeepSleep-Kit", "Lumi-001", "Lumi-002"], bundles)).toBe("lumi")
  })

  it("gives a kit-only listing to kits", () => {
    expect(rowForListing(["DeepSleep-Kit", "Night-Comfort-Kit"], bundles)).toBe("kits")
  })

  it("leaves mixed and unmapped listings unassigned", () => {
    expect(rowForListing(["Lumi-001", "Cervi-001"], bundles)).toBeNull()
    expect(rowForListing([], bundles)).toBeNull()
  })
})
