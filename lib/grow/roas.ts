import type { ProfitRow } from "./profit"

/** Fewer clicks than this say too little about a campaign. The conversion check uses the same number. */
const MIN_CLICKS = 100

export type RoasVerdict = "above" | "below" | "too_few_clicks" | "loses_before_ads"

export type RoasCheck = {
  /** Sales from ads for each rupiah spent on them; null without spend. */
  roas: number | null
  /** The ROAS where ads only pay for themselves, after Shopee fees and product cost. Null when unknown or impossible. */
  breakEven: number | null
  verdict: RoasVerdict | null
}

/** Compares a campaign's ROAS with what its product keeps from each sale. */
export function checkRoas(
  ads: { spend: number; sales: number; clicks: number },
  product: Pick<ProfitRow, "sales" | "fees" | "cost" | "costComplete"> | null
): RoasCheck {
  const roas = ads.spend > 0 ? ads.sales / ads.spend : null
  if (!product || product.sales <= 0 || !product.costComplete) return { roas, breakEven: null, verdict: null }

  const kept = product.sales - product.fees - product.cost
  if (kept <= 0) return { roas, breakEven: null, verdict: "loses_before_ads" }

  const breakEven = product.sales / kept
  if (roas === null) return { roas, breakEven, verdict: null }
  if (ads.clicks < MIN_CLICKS) return { roas, breakEven, verdict: "too_few_clicks" }
  return { roas, breakEven, verdict: roas >= breakEven ? "above" : "below" }
}
