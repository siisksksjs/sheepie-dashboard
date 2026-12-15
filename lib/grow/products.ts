export type ProductRowKey = "cervi" | "cervi_case" | "lumi" | "calmi" | "kits" | "other"

/** Ads are bought per listing and a listing sells several colours, so colours share one row. */
export const PRODUCT_ROWS: { key: ProductRowKey; label: string; skus: string[] }[] = [
  { key: "cervi", label: "CerviCloud pillow", skus: ["Cervi-001"] },
  { key: "cervi_case", label: "CerviCloud pillow case", skus: ["Cervi-002"] },
  { key: "lumi", label: "LumiCloud eye mask", skus: ["Lumi-001", "Lumi-002"] },
  { key: "calmi", label: "CalmiCloud earplug", skus: ["Calmi-001", "Calmi-002"] },
  { key: "kits", label: "Kits", skus: [] },
  { key: "other", label: "Other products", skus: [] },
]

const ROW_BY_SKU = new Map(PRODUCT_ROWS.flatMap(({ key, skus }) => skus.map((sku) => [sku, key] as const)))

export function rowLabel(key: ProductRowKey): string {
  return PRODUCT_ROWS.find((row) => row.key === key)?.label ?? key
}

export function rowForSku(sku: string, bundleSkus: ReadonlySet<string>): ProductRowKey {
  if (bundleSkus.has(sku)) return "kits"
  return ROW_BY_SKU.get(sku) ?? "other"
}

/**
 * The product a listing's ads belong to. Kits are sold as options inside the
 * eye mask and earplug listings, so they only count when nothing else is sold
 * there. Null means the spend cannot be given to one product.
 */
export function rowForListing(skus: string[], bundleSkus: ReadonlySet<string>): ProductRowKey | null {
  const rows = new Set(skus.map((sku) => rowForSku(sku, bundleSkus)))
  if (rows.size > 1) rows.delete("kits")
  return rows.size === 1 ? [...rows][0] : null
}
