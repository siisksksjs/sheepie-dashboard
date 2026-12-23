import { describe, expect, it } from "vitest"

import {
  parseBalance, parseClosure, parseFreightBill, parseFreightSettings, parseInBalance, parsePayment, parsePlanProduct, parsePlanSettings,
} from "./plan-forms"

const settings = {
  sharePercent: 40, minBalance: 0, targetDays: 60, leadDays: 41, slowLeadDays: 47,
  stopDaysBefore: 7, nextTransferOn: "2027-01-04", transferEveryDays: 14,
}
const product = { sku: "Cervi-001", isPlanned: true, cartonSize: 10, minQuantity: 80, supplierCost: 200000, packagingCost: 30000, category: " Umum ", boxPieces: 10, boxLength: 50, boxWidth: "40,5", boxHeight: "40.0", boxVaries: false }
const closure = {
  name: " Factory ", startDate: "2027-01-28", endDate: "2027-02-21", kind: "supplier_closed", upliftPercent: 0, isConfirmed: false,
}
const payment = { amount: 1_000, dueOn: "2027-01-15", paidOn: null, note: " Samples " }

const rejected = (result: object) => {
  expect(result).toMatchObject({ error: expect.any(String) })
  expect(result).not.toHaveProperty("value")
}

describe("parseBalance", () => {
  it.each([[0, 0], [12_500_000, 12_500_000], ["250000", 250_000],
    // Overdrawn, as finance's own pocket is too.
    [-8_400_000, -8_400_000], ["-5", -5], ["-0", 0],
  ])("accepts %j", (input, value) => {
    expect(parseBalance(input)).toEqual({ value })
  })

  it.each(["-", "--5", "- 5", -1e15, "", "  ", "abc", "1.000.000", "1e6", 1.5, NaN, Infinity, null, undefined, 1e15])("rejects %j", (input) => {
    rejected(parseBalance(input))
  })
})

describe("parsePlanSettings", () => {
  it("turns the form into the table's columns", () => {
    expect(parsePlanSettings(settings)).toEqual({
      value: {
        share_percent: 40, min_balance: 0, target_days: 60, lead_days: 41, slow_lead_days: 47,
        stop_days_before: 7, next_transfer_on: "2027-01-04", transfer_every_days: 14,
      },
    })
  })

  it.each([
    { sharePercent: 1 }, { sharePercent: 100 }, { targetDays: 14 }, { targetDays: 180 }, { leadDays: 1, slowLeadDays: 1 },
    { leadDays: 180, slowLeadDays: 180 }, { stopDaysBefore: 0 }, { stopDaysBefore: 60 }, { transferEveryDays: 1 }, { transferEveryDays: 90 },
  ])("accepts %j", (change) => {
    expect(parsePlanSettings({ ...settings, ...change })).toHaveProperty("value")
  })

  it.each([
    { sharePercent: 0 }, { sharePercent: 101 }, { sharePercent: "forty" }, { minBalance: -1 }, { targetDays: 13 }, { targetDays: 181 },
    { leadDays: 0 }, { leadDays: 181 }, { slowLeadDays: 40 }, { slowLeadDays: 181 }, { stopDaysBefore: -1 }, { stopDaysBefore: 61 },
    { transferEveryDays: 0 }, { transferEveryDays: 91 }, { transferEveryDays: 1.5 }, { nextTransferOn: "2027-02-30" },
    { nextTransferOn: "4 Jan" }, { nextTransferOn: "2027-13-01" },
  ])("rejects %j", (change) => {
    rejected(parsePlanSettings({ ...settings, ...change }))
  })

  it("rejects nothing at all", () => rejected(parsePlanSettings(null)))
})

describe("parsePlanProduct", () => {
  it("turns the form into the table's columns", () => {
    expect(parsePlanProduct(product)).toEqual({
      value: {
        sku: "Cervi-001", is_planned: true, carton_size: 10, min_quantity: 80, supplier_cost: 200000, packaging_cost: 30000,
        freight_category: "Umum", box_pieces: 10, box_length_cm: 50, box_width_cm: 40.5, box_height_cm: 40, box_varies: false,
      },
    })
  })

  it("reads a blank cost as unknown, not as zero", () => {
    expect(parsePlanProduct({ ...product, supplierCost: "", packagingCost: null })).toMatchObject({
      value: { supplier_cost: null, packaging_cost: null },
    })
    expect(parsePlanProduct({ ...product, packagingCost: 0 })).toMatchObject({ value: { packaging_cost: 0 } })
  })

  it.each([
    { cartonSize: 10, minQuantity: 85 }, { cartonSize: 0 }, { minQuantity: 0 }, { supplierCost: 0 }, { supplierCost: 1.5 },
    { supplierCost: "free" }, { packagingCost: -1 }, { sku: "" }, { isPlanned: "yes" },
    { boxPieces: 0 }, { boxPieces: "1.5" }, { boxLength: 0 }, { boxLength: "600" }, { boxWidth: "40,55" }, { boxHeight: "tall" }, { boxHeight: "1.200" },
    { category: 5 }, { category: "x".repeat(61) },
    // A form without the box must not wipe it.
    { boxVaries: undefined },
  ])("rejects %j", (change) => {
    rejected(parsePlanProduct({ ...product, ...change }))
  })

  it("takes a box as a whole or not at all, and names the field that is missing", () => {
    const none = { category: null, boxPieces: "", boxLength: "", boxWidth: "", boxHeight: null }
    expect(parsePlanProduct({ ...product, ...none })).toMatchObject({
      value: { freight_category: null, box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null },
    })
    expect(parsePlanProduct({ ...product, boxWidth: "" })).toEqual({
      error: "Enter the width too, or leave all four box fields empty.", field: "boxWidth",
    })
    expect(parsePlanProduct({ ...product, supplierCost: 0 })).toMatchObject({ field: "supplierCost" })
  })
})

describe("parseFreightSettings", () => {
  const form = { defaultForwarder: " Antara ", packagingDays: "25", freightDays: 0 }
  it("turns the form into the table's columns", () => {
    expect(parseFreightSettings(form)).toEqual({ value: { default_forwarder: "Antara", packaging_days: 25, freight_days: 0 } })
    expect(parseFreightSettings({ ...form, packagingDays: 180, freightDays: 180 })).toHaveProperty("value")
  })
  it.each([{ defaultForwarder: "" }, { defaultForwarder: 5 }, { packagingDays: -1 }, { packagingDays: 181 }, { freightDays: "" }, { freightDays: 181 }])(
    "rejects %j", (change) => {
      expect(parseFreightSettings({ ...form, ...change })).toEqual({ error: expect.any(String), field: Object.keys(change)[0] })
    },
  )
})

describe("parseClosure", () => {
  it("turns the form into the table's columns", () => {
    expect(parseClosure(closure)).toEqual({
      value: {
        id: null,
        row: {
          name: "Factory", start_date: "2027-01-28", end_date: "2027-02-21", kind: "supplier_closed",
          uplift_percent: 0, is_confirmed: false,
        },
      },
    })
    expect(parseClosure({ ...closure, id: "c1", endDate: "2027-01-28", upliftPercent: 500 })).toMatchObject({ value: { id: "c1" } })
  })

  it.each([
    { endDate: "2027-01-27" }, { startDate: "2027-02-30" }, { endDate: "" }, { name: "  " }, { kind: "holiday" },
    { upliftPercent: -1 }, { upliftPercent: 501 }, { isConfirmed: 1 }, { id: "" },
  ])("rejects %j", (change) => {
    rejected(parseClosure({ ...closure, ...change }))
  })
})

describe("parsePayment", () => {
  const today = "2026-12-22"
  const paid = (paidOn: string) => ({ ...payment, id: "p1", paidOn })

  it("accepts a paid date up to 180 days back", () => {
    expect(parsePayment(paid("2026-06-25"), today)).toMatchObject({ value: { row: { paid_on: "2026-06-25" } } })
  })

  it.each(["2026-06-24", "0026-12-22"])("refuses %s as a mistyped year", (paidOn) => {
    expect(parsePayment(paid(paidOn), today)).toEqual({ error: "Check the year of the paid date." })
  })

  it("keeps an older paid date that is already stored, but takes no other old one", () => {
    expect(parsePayment(paid("2026-01-05"), today, "2026-01-05")).toMatchObject({ value: { row: { paid_on: "2026-01-05" } } })
    expect(parsePayment(paid("2025-01-05"), today, "2026-01-05")).toEqual({ error: "Check the year of the paid date." })
  })

  it("takes a forwarder, or none", () => {
    expect(parsePayment({ ...payment, id: "p1", forwarder: " Aci 1 " }, today)).toMatchObject({ value: { forwarder: "Aci 1" } })
    expect(parsePayment({ ...payment, id: "p1", forwarder: null }, today).value?.forwarder).toBeUndefined()
    expect(parsePayment({ ...payment, batchId: "b1", kind: "freight", forwarder: "MTE" }, today)).toMatchObject({ value: { forwarder: "MTE" } })
    rejected(parsePayment({ ...payment, id: "p1", forwarder: 5 }, today))
    rejected(parsePayment({ ...payment, batchId: "b1", kind: "packaging", forwarder: "MTE" }, today))
    rejected(parsePayment({ ...payment, forwarder: "MTE" }, today))
  })

  it("takes a tick that the amount is the one billed", () => {
    expect(parsePayment({ ...payment, id: "p1", isBilled: true }, today)).toMatchObject({ value: { isBilled: true } })
    for (const isBilled of [undefined, false]) expect(parsePayment({ ...payment, id: "p1", isBilled }, today).value?.isBilled).toBeUndefined()
    rejected(parsePayment({ ...payment, id: "p1", isBilled: "yes" }, today))
  })

  it("names the rule for a side of a box", () => {
    const product = { sku: "A", isPlanned: true, cartonSize: 1, minQuantity: 1, supplierCost: null, packagingCost: null, category: null, boxPieces: 1, boxLength: 1, boxWidth: 1, boxHeight: 1, boxVaries: false }
    for (const field of ["boxLength", "boxWidth", "boxHeight"]) {
      expect(parsePlanProduct({ ...product, [field]: "40.55" })).toEqual({ error: "Enter centimetres, up to 500 and with one decimal at most.", field })
    }
  })

  it("turns the form into the table's columns", () => {
    expect(parsePayment(payment, today)).toEqual({
      value: { id: null, shipment: null, row: { amount: 1_000, due_on: "2027-01-15", paid_on: null, note: "Samples" } },
    })
    expect(parsePayment({ ...payment, id: "p1", paidOn: "", note: "" }, today)).toMatchObject({
      value: { id: "p1", row: { paid_on: null, note: null } },
    })
  })

  it.each(["supplier", "packaging", "freight"])("ties a new %s bill to a shipment", (kind) => {
    expect(parsePayment({ ...payment, batchId: "b1", kind }, today)).toMatchObject({
      value: { id: null, shipment: { batchId: "b1", kind } },
    })
    expect(parsePayment({ ...payment, batchId: "", kind: null }, today)).toMatchObject({ value: { shipment: null } })
  })

  it.each([
    { batchId: "b1" }, { kind: "supplier" }, { batchId: "b1", kind: "other" }, { batchId: "b1", kind: "arrival" }, { batchId: 5, kind: "supplier" },
    { id: "p1", batchId: "b1", kind: "freight" },
    { amount: 0 }, { amount: -5 }, { amount: 10.5 }, { amount: "ten" }, { amount: "" }, { dueOn: "2027-02-30" }, { dueOn: "" },
    { paidOn: "yesterday" }, { id: "" }, { note: 5 },
  ])("rejects %j", (change) => {
    rejected(parsePayment({ ...payment, ...change }, today))
  })
})

describe("parseInBalance", () => {
  it("needs a paid date to put a payment in the balance", () => {
    rejected(parseInBalance({ inBalance: true, paidOn: null }))
    expect(parseInBalance({ inBalance: true, paidOn: "2026-12-22" })).toEqual({ value: true })
    expect(parseInBalance({ inBalance: false, paidOn: null })).toEqual({ value: false })
    rejected(parseInBalance({ inBalance: "true", paidOn: "2026-12-22" }))
  })
})

describe("the answer about the rest", () => {
  it("is passed on when given, and must be yes or no", () => {
    expect(parsePayment({ ...payment, id: "p1", isRestDue: true }, "2026-12-22")).toMatchObject({ value: { isRestDue: true } })
    expect(parsePayment({ ...payment, id: "p1", isRestDue: false }, "2026-12-22")).toMatchObject({ value: { isRestDue: false } })
    expect(parsePayment({ ...payment, id: "p1" }, "2026-12-22").value?.isRestDue).toBeUndefined()
    rejected(parsePayment({ ...payment, id: "p1", isRestDue: "yes" }, "2026-12-22"))
  })
})

describe("parseFreightBill", () => {
  it("keeps what is right and drops the rest", () => {
    expect(parseFreightBill(1_000, "2027-01-10")).toEqual({ amount: 1_000, paidOn: "2027-01-10", dropped: null })
    expect(parseFreightBill(undefined, undefined)).toEqual({ amount: null, paidOn: null, dropped: null })
    expect(parseFreightBill(0, "2027-02-30")).toEqual({ amount: null, paidOn: null, dropped: "amount" })
    expect(parseFreightBill(1_000, "2027-02-30")).toEqual({ amount: 1_000, paidOn: null, dropped: "date" })
    // A typo in the amount must not record the old estimate as paid.
    expect(parseFreightBill(1.5, "2027-01-10")).toEqual({ amount: null, paidOn: null, dropped: "amount" })
  })
})
