import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Client } from "pg"

const databaseUrl = process.env.TEST_INSIGHTS_DATABASE_URL

if (!databaseUrl) {
  describe.skip("shopee insights PostgreSQL integration", () => {
    it("requires an isolated TEST_INSIGHTS_DATABASE_URL", () => {})
  })
} else {
  describe("shopee insights PostgreSQL integration", () => {
    let db: Client

    beforeAll(async () => {
      db = new Client({ connectionString: databaseUrl })
      await db.connect()
      const existing = await db.query("select to_regclass('public.orders') as orders")
      if (existing.rows[0].orders) throw new Error("Use an empty disposable database.")
      await db.query(`
        CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
        CREATE SCHEMA auth;
        CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('role', true) $$;
        GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
        CREATE TABLE orders (id uuid PRIMARY KEY, order_id text, channel text, source text, status text, external_created_at timestamptz);
        CREATE TABLE order_line_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid REFERENCES orders(id), sku text);
      `)
      await db.query(await readFile("supabase/migrations/20261215000100_add_shopee_insights.sql", "utf8"))
    })
    afterAll(() => db?.end())

    async function asRole<T>(role: string, run: () => Promise<T>): Promise<T> {
      await db.query(`SET ROLE ${role}`)
      try {
        return await run()
      } finally {
        await db.query("RESET ROLE")
      }
    }
    const claim = (key: string, hours: number | null) =>
      asRole("service_role", async () => (await db.query("select claim_grow_alert($1,$2) as ok", [key, hours])).rows[0].ok)

    it("claims an alert once per quiet period", async () => {
      expect(await claim("a", 24)).toBe(true)
      expect(await claim("a", 24)).toBe(false)
      expect(await claim("a", 0)).toBe(true)
    })

    it("never repeats an alert with no quiet period", async () => {
      expect(await claim("b", null)).toBe(true)
      expect(await claim("b", null)).toBe(false)
    })

    it("reports repeat buyers without exposing buyer keys", async () => {
      const order = async (created: string, key: string | null, sku: string, status = "shipped") => {
        const id = randomUUID()
        await db.query("insert into orders values ($1,$2,'shopee','shopee_api',$3,$4)", [id, id, status, created])
        await db.query("insert into order_line_items(order_id,sku) values ($1,$2)", [id, sku])
        await db.query("insert into shopee_order_buyers(order_id,buyer_key) values ($1,$2)", [id, key])
      }
      await order("2026-11-01T03:00:00Z", "k1", "Lumi-001")
      await order("2026-11-11T03:00:00Z", "k1", "Calmi-002")
      await order("2026-11-05T03:00:00Z", "k2", "Lumi-001")
      await order("2026-11-06T03:00:00Z", null, "Lumi-001")
      await order("2026-11-20T03:00:00Z", "k2", "Lumi-001", "cancelled")

      const repeat = await asRole(
        "authenticated",
        async () => (await db.query("select get_shopee_repeat_buyers() as r")).rows[0].r
      )
      expect(repeat).toMatchObject({ buyers: 2, repeat_buyers: 1, orders: 3, median_days_between: 10 })
      expect(repeat.second_order).toEqual([{ sku: "Calmi-002", orders: 1 }])
      expect(JSON.stringify(repeat)).not.toContain("k1")
    })

    it("keeps signed-in users to reading, and out of buyer keys", async () => {
      const denied = (sql: string) => expect(asRole("authenticated", () => db.query(sql))).rejects.toThrow(/permission denied/)
      await denied("select * from shopee_order_buyers")
      await denied("select * from grow_alerts")
      await denied("insert into shopee_ad_balance(read_at,balance) values (now(),1)")
      await denied("select claim_grow_alert('x',1)")
      expect((await asRole("authenticated", () => db.query("select * from grow_events"))).rowCount).toBeGreaterThan(0)
    })

    it("seeds double dates, paydays and Ramadan", async () => {
      const { rows } = await db.query("select name, start_date::text, end_date::text, kind from grow_events")
      const find = (name: string, start: string) => rows.find((r) => r.name === name && r.start_date === start)
      expect(find("12.12", "2026-12-12")).toMatchObject({ end_date: "2026-12-12", kind: "double_date" })
      expect(find("Payday Feb 2027", "2027-02-25")).toMatchObject({ end_date: "2027-02-28", kind: "payday" })
      expect(find("Ramadan 2027 (expected)", "2027-02-08")).toMatchObject({ end_date: "2027-03-09", kind: "other" })
      expect(rows.filter((r) => r.kind === "double_date")).toHaveLength(18)
    })
  })
}
