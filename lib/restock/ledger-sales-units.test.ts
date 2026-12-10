import { describe, expect, it } from "vitest"

import { buildLedgerSalesUnitsBySku } from "./ledger-sales-units"

describe("buildLedgerSalesUnitsBySku", () => {
  it("nets sales against cancellations and ignores other movements", () => {
    const result = buildLedgerSalesUnitsBySku(["Calmi-001", "Calmi-002"], [
      { sku: "Calmi-002", movement_type: "OUT_SALE", quantity: -3 },
      { sku: "Calmi-002", movement_type: "OUT_SALE", quantity: -1 },
      { sku: "Calmi-002", movement_type: "RETURN", quantity: 1 },
      { sku: "Calmi-002", movement_type: "IN_PURCHASE", quantity: 200 },
      { sku: "Calmi-002", movement_type: "OUT_PROMO", quantity: -11 },
      { sku: "Calmi-001", movement_type: "OUT_SALE", quantity: -2 },
      { sku: "Lumi-001", movement_type: "OUT_SALE", quantity: -5 },
    ])

    expect(result.get("Calmi-002")).toBe(3)
    expect(result.get("Calmi-001")).toBe(2)
    expect(result.has("Lumi-001")).toBe(false)
  })

  it("keeps the colour recorded at sale time instead of today's kit composition", () => {
    // Kit sold while it shipped blue: the ledger row says Calmi-001.
    const result = buildLedgerSalesUnitsBySku(["Calmi-001", "Calmi-002"], [
      {
        sku: "Calmi-001",
        movement_type: "OUT_SALE",
        quantity: -1,
      },
    ])

    expect(result.get("Calmi-001")).toBe(1)
    expect(result.get("Calmi-002")).toBe(0)
  })

  it("never reports negative sales when returns exceed sales in the window", () => {
    const result = buildLedgerSalesUnitsBySku(["Cervi-001"], [
      { sku: "Cervi-001", movement_type: "RETURN", quantity: 2 },
    ])

    expect(result.get("Cervi-001")).toBe(0)
  })
})
