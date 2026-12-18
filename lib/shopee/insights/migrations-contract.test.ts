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

describe("shopee insights schedule migration", () => {
  const source = () => readFile("supabase/migrations/20261215000200_schedule_shopee_insights.sql", "utf8")

  // Jakarta is UTC+7: hourly at :20, daily at 05:30 and 06:30 and again at 07:30, Mondays at 06:00, the email at 08:00.
  it.each([
    ["shopee-insights-ads-hourly", "20 * * * *", "ads_hourly"],
    ["shopee-insights-daily", "30 22,23 * * *", "daily"],
    ["shopee-insights-daily-retry", "30 0 * * *", "daily"],
    ["shopee-insights-weekly", "0 23 * * 0", "weekly"],
    ["shopee-insights-digest", "0 1 * * *", "digest"],
  ])("schedules %s", async (name, schedule, job) => {
    expect(await source()).toContain(`('${name}', '${schedule}', '${job}')`)
  })

  it("replaces existing jobs and calls the route with the stored secret", async () => {
    const sql = await source()
    expect(sql.indexOf("cron.unschedule")).toBeGreaterThan(-1)
    expect(sql.indexOf("cron.unschedule")).toBeLessThan(sql.indexOf("cron.schedule("))
    expect(sql).toContain("https://dashboard.sheepiesleep.com/api/shopee/insights")
    expect(sql).toContain("'x-shopee-sync-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'shopee_sync_secret')")
    expect(sql).toContain("timeout_milliseconds := 290000")
  })
})

describe("shopee offers migration", () => {
  it.each(["shopee_model_prices", "shopee_discounts"])("%s is readable by signed-in users and nobody else", async (table) => {
    const sql = await readFile("supabase/migrations/20261216000100_add_shopee_offers.sql", "utf8")
    expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated`)
    expect(sql).toContain(`GRANT ALL ON ${table} TO service_role`)
    expect(sql).toContain(`GRANT SELECT ON ${table} TO authenticated`)
    expect(sql).toMatch(new RegExp(`ON ${table} FOR SELECT TO authenticated USING \\(true\\)`))
  })
})

describe("shopee extras migration", () => {
  it.each(["grow_settings", "shopee_extras_offers", "shopee_extras_log", "shopee_extras_sales"])(
    "%s is readable by signed-in users and changed only by the server",
    async (table) => {
      const sql = await readFile("supabase/migrations/20261216000200_add_shopee_extras.sql", "utf8")
      expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
      expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated`)
      expect(sql).toContain(`GRANT ALL ON ${table} TO service_role`)
      expect(sql).toContain(`GRANT SELECT ON ${table} TO authenticated`)
      expect(sql).not.toMatch(new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* ON ${table} TO authenticated`))
    }
  )
})

describe("shopee gifts migration", () => {
  it("only adds a column that old offers can leave empty", async () => {
    const sql = (await readFile("supabase/migrations/20261216000300_add_shopee_gifts.sql", "utf8")).replace(/--.*/g, "").trim()
    expect(sql).toBe("ALTER TABLE shopee_extras_offers ADD COLUMN min_spend NUMERIC(14,0) CHECK (min_spend > 0);")
  })
})

describe("shopee vouchers migration", () => {
  it("is readable by signed-in users and changed only by the server", async () => {
    const sql = await readFile("supabase/migrations/20261217000100_add_shopee_vouchers.sql", "utf8")
    expect(sql).toContain("ALTER TABLE shopee_vouchers ENABLE ROW LEVEL SECURITY")
    expect(sql).toContain("REVOKE ALL ON shopee_vouchers FROM PUBLIC, anon, authenticated")
    expect(sql).toContain("GRANT ALL ON shopee_vouchers TO service_role")
    expect(sql).toContain("GRANT SELECT ON shopee_vouchers TO authenticated")
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* TO authenticated/)
  })
})

describe("shopee bundles migration", () => {
  it("is readable by signed-in users and changed only by the server", async () => {
    const sql = await readFile("supabase/migrations/20261217000200_add_shopee_bundles.sql", "utf8")
    expect(sql).toContain("ALTER TABLE shopee_bundles ENABLE ROW LEVEL SECURITY")
    expect(sql).toContain("REVOKE ALL ON shopee_bundles FROM PUBLIC, anon, authenticated")
    expect(sql).toContain("GRANT ALL ON shopee_bundles TO service_role")
    expect(sql).toContain("GRANT SELECT ON shopee_bundles TO authenticated")
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* TO authenticated/)
  })
})

describe("shopee flash sales migration", () => {
  it.each(["shopee_flash_settings", "shopee_flash_sales", "shopee_flash_runs"])("%s is readable by signed-in users and changed only by the server", async (table) => {
    const sql = await readFile("supabase/migrations/20261218000100_add_shopee_flash_sales.sql", "utf8")
    expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated`)
    expect(sql).toContain(`GRANT ALL ON ${table} TO service_role`)
    expect(sql).toContain(`GRANT SELECT ON ${table} TO authenticated`)
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* TO authenticated/)
  })

  it("starts switched off, with the four single options, Rp100 off and 1 in stock", async () => {
    const sql = await readFile("supabase/migrations/20261218000100_add_shopee_flash_sales.sql", "utf8")
    expect(sql).toContain("enabled BOOLEAN NOT NULL DEFAULT false")
    expect(sql).toContain("'{307549315765,292953005422,292953005431,435804255043}'")
    expect(sql).toContain("off_amount INTEGER NOT NULL DEFAULT 100")
    expect(sql).toContain("stock INTEGER NOT NULL DEFAULT 1")
  })
})

describe("shopee flash sales schedule migration", () => {
  it("runs hourly at minute 40 and calls the route with the stored secret", async () => {
    const sql = await readFile("supabase/migrations/20261218000200_schedule_shopee_flash_sales.sql", "utf8")
    expect(sql).toContain("'shopee-flash-sales'")
    expect(sql).toContain("'40 * * * *'")
    expect(sql.indexOf("cron.unschedule")).toBeLessThan(sql.indexOf("cron.schedule("))
    expect(sql).toContain("https://dashboard.sheepiesleep.com/api/shopee/flash-sales")
    expect(sql).toContain("'x-shopee-sync-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'shopee_sync_secret')")
  })
})
