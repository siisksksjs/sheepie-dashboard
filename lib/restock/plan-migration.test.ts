import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const TABLES = [
  "restock_plan_products",
  "restock_plan_settings",
  "restock_freight_rates",
  "restock_closures",
  "restock_payments",
  "restock_balance_snapshots",
]

describe("restock plan migration", () => {
  const source = () => readFile("supabase/migrations/20261222000100_add_restock_plan.sql", "utf8")

  it.each(TABLES)("%s is readable by signed-in users and changed only by the server", async (table) => {
    const sql = await source()
    expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated`)
    expect(sql).toContain(`GRANT ALL ON ${table} TO service_role`)
    expect(sql).toContain(`GRANT SELECT ON ${table} TO authenticated`)
    expect(sql).toMatch(new RegExp(`ON ${table} FOR SELECT TO authenticated USING \\(true\\)`))
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* TO (authenticated|anon|PUBLIC)/)
  })

  it("stops orders 11 days before a closure: the longest a seller took to reach the forwarder", async () => {
    expect(await source()).toMatch(/stop_days_before INTEGER NOT NULL DEFAULT 11 /)
    expect(await source()).toContain("INSERT INTO restock_plan_settings DEFAULT VALUES")
  })

  it("knows no arrival cost: packaging and freight are two bills", async () => {
    expect(await source()).not.toMatch(/arrival/i)
  })

  it("stores a balance reading without naming where the money is kept", async () => {
    const sql = await source()
    const table = sql.match(/CREATE TABLE restock_balance_snapshots \(([\s\S]*?)\n\);/)?.[1] ?? ""
    for (const column of ["read_at", "source_updated_at", "balance", "income_through", "expenses_through", "next_split_on", "next_split_amount", "cash_now"]) {
      expect(table).toMatch(new RegExp(`^  ${column} [A-Z0-9(),]+ NOT NULL,?$`, "m"))
    }
    expect(table).toMatch(/^  share_percent NUMERIC\(5,2\) NOT NULL CHECK/m)
    for (const mark of ["is_before_upload", "is_before_settings"]) {
      expect(table).toMatch(new RegExp(`^  ${mark} BOOLEAN NOT NULL DEFAULT false,?$`, "m"))
    }
  })

  it("keeps a mark for each balance, and only on a paid bill", async () => {
    const table = (await source()).match(/CREATE TABLE restock_payments \(([\s\S]*?)\n\);/)?.[1] ?? ""
    for (const [column, type] of [["in_balance_at", "TIMESTAMPTZ"], ["expense_ref", "TEXT UNIQUE"], ["pocket_tick", "BOOLEAN"]]) {
      expect(table).toContain(`\n  ${column} ${type},\n`)
      expect(table).toContain(`CHECK (${column} IS NULL OR paid_on IS NOT NULL)`)
    }
  })

  it("is one transaction, so a failure leaves nothing half made", async () => {
    const statements = (await source()).replace(/^\s*--.*$/gm, "").trim()
    expect(statements).toMatch(/^BEGIN;/)
    expect(statements).toMatch(/\nCOMMIT;$/)
    expect(statements.match(/^(BEGIN|COMMIT|ROLLBACK);/gm)).toEqual(["BEGIN;", "COMMIT;"])
  })

  it("puts in only the settings and the closures, none of the shop's own figures", async () => {
    const tracking = await readFile("supabase/migrations/20261222000170_add_forwarder_tracking.sql", "utf8")
    const written = `${await source()}${tracking}`.replace(/--.*$/gm, "").match(/\b(INSERT INTO|UPDATE|COPY|MERGE INTO) \w+/g)
    expect(written).toEqual(["INSERT INTO restock_plan_settings", "INSERT INTO restock_closures"])
  })
})

describe("finance pocket schedule", () => {
  const source = () => readFile("supabase/migrations/20261222000200_schedule_finance_pocket_sync.sql", "utf8")
  const code = async () => (await source()).replace(/^\s*--.*$/gm, "")

  it("reads finance once a day at 06:00 in Jakarta", async () => {
    expect(await code()).toMatch(/cron\.schedule\(\s*'finance-pocket-sync',\s*'0 23 \* \* \*',/)
  })

  it("takes the old job away before it makes the new one", async () => {
    const sql = await code()
    const [removed, made] = [sql.indexOf("cron.unschedule('finance-pocket-sync')"), sql.indexOf("cron.schedule(")]
    expect(removed).toBeGreaterThan(-1)
    expect(removed).toBeLessThan(made)
    expect(sql).toMatch(/IF EXISTS \(SELECT 1 FROM cron\.job WHERE jobname = 'finance-pocket-sync'\)/)
    expect(sql.match(/cron\.schedule\(/g)).toHaveLength(1)
  })

  it("calls the route with the secret from the Vault, never a written one", async () => {
    const sql = await code()
    expect(sql).toContain("url := 'https://dashboard.sheepiesleep.com/api/finance-pocket/sync'")
    expect(sql).toMatch(
      /'x-finance-pocket-sync-secret', \(SELECT decrypted_secret FROM vault\.decrypted_secrets WHERE name = 'finance_pocket_sync_secret'\)/,
    )
  })
})

describe("forwarder tracking migrations", () => {
  const table = () => readFile("supabase/migrations/20261222000170_add_forwarder_tracking.sql", "utf8")
  const schedule = async () => (await readFile("supabase/migrations/20261222000210_schedule_forwarder_tracking.sql", "utf8")).replace(/^\s*--.*$/gm, "")

  it("lets signed-in users read the tracking and only the server write it", async () => {
    const sql = await table()
    for (const line of [
      "ALTER TABLE restock_tracking ENABLE ROW LEVEL SECURITY", "REVOKE ALL ON restock_tracking FROM PUBLIC, anon, authenticated",
      "GRANT ALL ON restock_tracking TO service_role", "GRANT SELECT ON restock_tracking TO authenticated", "FOR SELECT TO authenticated USING (true)",
    ]) expect(sql).toContain(line)
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* TO (authenticated|anon|PUBLIC)/)
  })

  it("adds the mark of a filled-in China warehouse date, and lets a number that was never read be checked at once", async () => {
    const sql = await table()
    expect(sql).toContain("ALTER TABLE inventory_purchase_batches ADD COLUMN china_filled_on DATE;")
    expect(sql).toContain("asked_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch'")
  })

  it("has no column for the buyer, the destination or the marking code", async () => {
    const [, columns] = (await table()).match(/CREATE TABLE restock_tracking \(([\s\S]*?)\n\);/) ?? []
    expect([...columns.matchAll(/^  (\w+) /gm)].map(([, name]) => name)).toEqual([
      "receipt", "batch_id", "forwarder", "china_on", "container_on", "shipped_on", "jakarta_on", "jakarta_warehouse_on", "delivered_on",
      "cartons", "volume_m3", "boxes", "checked_at", "problem", "asked_at",
    ])
  })

  it("reads once a day at 06:10 in Jakarta, with the header and the secret of the finance job", async () => {
    const sql = await schedule()
    expect(sql).toMatch(/cron\.schedule\(\s*'forwarder-tracking',\s*'10 23 \* \* \*',/)
    expect(sql).toMatch(/IF EXISTS \(SELECT 1 FROM cron\.job WHERE jobname = 'forwarder-tracking'\)/)
    expect(sql).toContain("url := 'https://dashboard.sheepiesleep.com/api/forwarder-tracking/sync'")
    expect(sql).toMatch(
      /'x-finance-pocket-sync-secret', \(SELECT decrypted_secret FROM vault\.decrypted_secrets WHERE name = 'finance_pocket_sync_secret'\)/,
    )
  })
})
