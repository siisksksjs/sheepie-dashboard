import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const READABLE = [
  "shopee_ad_campaigns",
  "shopee_ad_daily",
  "shopee_ad_shop_daily",
  "shopee_ad_balance",
  "shopee_listing_daily",
  "shopee_reviews",
  "shopee_keywords",
  "grow_events",
  "shopee_insight_runs",
]
const SERVICE_ONLY = ["shopee_order_buyers", "grow_alerts"]

describe("shopee insights tables migration", () => {
  const source = () => readFile("supabase/migrations/20261215000100_add_shopee_insights.sql", "utf8")

  it.each([...READABLE, ...SERVICE_ONLY])("%s has RLS and no default access", async (table) => {
    const sql = await source()
    expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated`)
  })

  it.each(READABLE)("%s is readable by signed-in users", async (table) => {
    expect(await source()).toContain(`GRANT SELECT ON ${table} TO authenticated`)
  })

  it.each(SERVICE_ONLY)("%s is service role only", async (table) => {
    expect(await source()).not.toContain(`GRANT SELECT ON ${table} TO authenticated`)
  })

  it("has no column for buyer usernames or review order numbers", async () => {
    const sql = await source()
    expect(sql).not.toMatch(/username/i)
    expect(sql).not.toMatch(/order_sn/i)
  })
})
