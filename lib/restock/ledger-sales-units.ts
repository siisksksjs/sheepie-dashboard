type LedgerSalesRow = {
  sku: string
  movement_type: string
  quantity: number
}

/**
 * Net units sold per SKU, read from the inventory ledger.
 *
 * Sales post OUT_SALE rows (negative) and cancellations post RETURN rows
 * (positive), already expanded into the component SKU and colour that was
 * actually shipped. Reading the ledger keeps past velocity stable when a kit's
 * composition changes later, unlike re-expanding old orders with today's
 * compositions.
 */
export function buildLedgerSalesUnitsBySku(skus: string[], rows: LedgerSalesRow[]) {
  const units = new Map(skus.map((sku) => [sku, 0]))

  for (const row of rows) {
    if (!units.has(row.sku)) continue
    if (row.movement_type !== "OUT_SALE" && row.movement_type !== "RETURN") continue
    units.set(row.sku, (units.get(row.sku) || 0) - row.quantity)
  }

  for (const [sku, value] of units) {
    units.set(sku, Math.max(0, value))
  }

  return units
}
