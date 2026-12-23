import { addDays } from "@/lib/grow/dates"

import type { Closure, PlanInput, PlanProduct } from "./plan"

const TODAY = "2026-12-22"

function product(
  sku: string, name: string, stock: number, dailySales: number, profitPerUnit: number,
  [supplierCost, packagingCost, freightPerPiece, cartonSize, minQuantity]: number[], incoming: PlanProduct["incoming"] = [],
): PlanProduct {
  // A carton is the forwarder's box.
  const freightBox = { cost: freightPerPiece * cartonSize, pieces: cartonSize, varies: false }
  return { sku, name, stock, dailySales, profitPerUnit, supplierCost, packagingCost, freightBox, cartonSize, minQuantity, incoming }
}

function closure(name: string, start: string, end: string, kind: Closure["kind"], confirmed: boolean): Closure {
  return { name, start, end, kind, upliftPercent: 0, confirmed }
}

/** An invented shop, in whole rupiah. It pays packaging and freight together, on landing. */
export function sampleShop(balance: number, paidToday = 10_000_000, income = 800_000): PlanInput {
  const cervi = [200_000, 30_000, 28_000, 10, 80]
  const lumi = [60_000, 6_000, 6_000, 80, 80]
  // The first transfer covers the 13 days since today, later ones a fortnight.
  const transfers = Array.from({ length: 16 }, (_, k) => ({
    date: addDays("2027-01-04", 14 * k),
    amount: income * (k === 0 ? 13 : 14),
  }))

  return {
    today: TODAY,
    products: [
      product("Cervi-001", "CerviCloud Pillow", 40, 1.6, 450_000, cervi),
      product("Lumi-002", "Lumi Apricot", 120, 2.2, 130_000, lumi),
      product("Lumi-001", "Lumi Blue", 60, 2.5, 130_000, lumi, [{ date: "2027-01-22", quantity: 240 }]),
      product("Calmi", "Calmi", 30, 6, 40_000, [8_000, 2_000, 1_000, 75, 75], [{ date: "2027-01-12", quantity: 600 }]),
    ],
    balance,
    minBalance: 0,
    transfers,
    payments: [
      { date: TODAY, amount: paidToday },
      { date: "2026-12-29", amount: 1_000_000 },
      { date: "2027-01-12", amount: 2_000_000 },
      { date: "2027-01-22", amount: 2_000_000 },
    ],
    closures: [
      closure("Chinese New Year", "2027-01-28", "2027-02-21", "supplier_closed", false),
      closure("Lebaran", "2027-03-09", "2027-03-15", "delivery_closed", false),
      closure("Qingming", "2027-04-03", "2027-04-05", "supplier_closed", true),
      closure("Labour Day", "2027-05-01", "2027-05-05", "supplier_closed", true),
    ],
    leadDays: 41,
    slowLeadDays: 47,
    packagingDays: 999,
    freightDays: 0,
    targetDays: 60,
    stopDaysBefore: 7,
  }
}
