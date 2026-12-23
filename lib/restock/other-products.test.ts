import { describe, expect, it } from "vitest"

import type { RestockPlanProductRow } from "@/lib/types/database.types"

import { missingFromPlan, newProductRow, orderSize, settingsRows, whyNoOrders } from "./other-products"

const TODAY = "2026-12-23"
const rates = [{ forwarder: "Antara", category: "Umum", ratePerM3: 3_500_000 }]
const known: RestockPlanProductRow = {
  sku: "Cozy-001", is_planned: true, carton_size: 20, min_quantity: 20, supplier_cost: 90_000, packaging_cost: 5_000, freight_category: "Umum",
  box_pieces: 20, box_length_cm: 60, box_width_cm: 40, box_height_cm: 50, box_varies: false, ships_inside: false, costs_checked_on: TODAY,
}
const why = (row: Partial<RestockPlanProductRow> | null, facts = {}) =>
  whyNoOrders(row && { ...known, ...row }, { dailySales: 1, profitPerUnit: 1_000, forwarder: "Antara", rates, ...facts })

describe("whyNoOrders", () => {
  it("names the costs that are missing", () => {
    expect(why({ supplier_cost: null, packaging_cost: null })).toEqual({
      text: "No orders suggested: add its supplier cost and packaging cost.", action: { label: "Add costs", opens: "products" },
    })
    expect(why({ box_pieces: null })?.text).toBe("No orders suggested: add its box size.")
    // A product nobody has set up yet.
    expect(why(null)?.text).toBe("No orders suggested: add its supplier cost, packaging cost, freight category and box size.")
  })

  it("says so when it is switched off, unless a cost is missing too", () => {
    expect(why({ is_planned: false })).toEqual({
      text: "Orders are switched off in Settings.", action: { label: "Open settings", opens: "products" },
    })
    expect(why({ is_planned: false, packaging_cost: null })?.text).toBe("No orders suggested: add its packaging cost.")
  })

  it("asks nothing of a product that only travels inside other boxes", () => {
    const inside = { text: "No orders suggested: it travels inside other boxes, so order it with those.", action: null }
    const noBox = { ships_inside: true, box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null }
    expect(why({ ...noBox, supplier_cost: null, packaging_cost: null, freight_category: null })).toEqual(inside)
    expect(why(noBox)).toEqual(inside)
    // With a box of its own it can be ordered alone.
    expect(why({ ships_inside: true })).toBeNull()
  })

  it("names a price the forwarder lacks, where it can be entered", () => {
    expect(why({ freight_category: "Semi Garment" })).toEqual({
      text: "No orders suggested: Antara has no price for Semi Garment.", action: { label: "Open freight", opens: "freight" },
    })
  })

  it("says what keeps a product with all its costs from being ordered", () => {
    expect(why({}, { dailySales: 0, profitPerUnit: null })).toEqual({ text: "No orders suggested until it sells.", action: null })
    expect(why({}, { profitPerUnit: null })).toEqual({ text: "No orders suggested: no recent order shows its price.", action: null })
    expect(why({}, { profitPerUnit: 0 })).toEqual({
      text: "No orders suggested: it sells for less than it costs.", action: { label: "Check costs", opens: "products" },
    })
    // This one is planned.
    expect(why({})).toBeNull()
  })
})

describe("orderSize", () => {
  it("is empty until someone has typed it", () => {
    const untyped = { carton: "", smallest: "" }
    expect(orderSize(newProductRow("New", TODAY))).toEqual(untyped)
    // Made by a freight category chosen for a bill.
    expect(orderSize({ ...newProductRow("New", TODAY), freight_category: "Umum" })).toEqual(untyped)
  })

  it("is what the row says once that was typed", () => {
    expect(orderSize(known)).toEqual({ carton: "20", smallest: "20" })
    expect(orderSize({ ...known, supplier_cost: null, packaging_cost: null })).toEqual({ carton: "20", smallest: "20" })
    // Costs are only ever saved together with a size.
    expect(orderSize({ ...newProductRow("New", TODAY), supplier_cost: 5_000 })).toEqual({ carton: "1", smallest: "1" })
    expect(orderSize({ ...newProductRow("New", TODAY), min_quantity: 10 })).toEqual({ carton: "1", smallest: "10" })
  })
})

describe("missingFromPlan", () => {
  const none = { supplier_cost: null, packaging_cost: null }
  const skip = (sku: string, why: "no cost" | "no sales" | "sells below cost" = "no cost") => ({ sku, name: sku, why })
  const plan = (rows: RestockPlanProductRow[], skipped: ReturnType<typeof skip>[], others: string[] = [], hasTimeline = true) =>
    missingFromPlan({ productRows: rows, skipped, others: others.map((sku) => ({ sku })), input: hasTimeline ? {} : null }).map(({ sku }) => sku)

  it("leaves out what the timeline says, unless there is none", () => {
    expect(plan([{ ...known, ...none }], [skip("Cozy-001")], ["Cozy-001"])).toEqual([])
    expect(plan([{ ...known, ...none }], [skip("Cozy-001")], ["Cozy-001"], false)).toEqual(["Cozy-001"])
  })

  it("names one without a row in the timeline only when all its costs are known", () => {
    expect(plan([{ ...known, ...none }], [skip("Cozy-001")])).toEqual([])
    expect(plan([{ ...known, box_pieces: null }], [skip("Cozy-001")], [], false)).toEqual([])
    expect(plan([known], [skip("Cozy-001", "no sales")])).toEqual(["Cozy-001"])
    // The forwarder's price was taken away.
    expect(plan([known], [skip("Cozy-001")])).toEqual(["Cozy-001"])
  })

  it("never names one that travels inside other boxes", () => {
    expect(plan([{ ...known, ...none, ships_inside: true, box_pieces: null }], [skip("Cozy-001")], ["Cozy-001"], false)).toEqual([])
  })
})

describe("settingsRows", () => {
  it("adds the products without a row, by name, ready to be planned once their costs are in", () => {
    const names = { "Cozy-001": "Cozy", "B-1": "Bolster", "A-1": "Anklet" }
    const others = ["Cozy-001", "B-1", "A-1"].map((sku) => ({ sku }))
    const rows = settingsRows({ productRows: [known], others, names }, TODAY)
    expect(rows).toEqual([{ row: known, isNew: false }, { row: newProductRow("A-1", TODAY), isNew: true }, { row: newProductRow("B-1", TODAY), isNew: true }])
    expect(rows[1].row).toMatchObject({ sku: "A-1", is_planned: true, carton_size: 1, min_quantity: 1, supplier_cost: null, packaging_cost: null, box_pieces: null })
  })
})
