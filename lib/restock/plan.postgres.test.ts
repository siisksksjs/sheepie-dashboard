import { randomUUID } from "node:crypto"
import { access, readFile } from "node:fs/promises"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Client } from "pg"

import { freightCost } from "./freight"
import { toFreightProduct, toFreightRate } from "./plan-bills"

const databaseUrl = process.env.TEST_RESTOCK_DATABASE_URL

const TABLES = [
  "restock_plan_products",
  "restock_plan_settings",
  "restock_freight_rates",
  "restock_closures",
  "restock_payments",
  "restock_balance_snapshots",
  "restock_tracking",
]
const SKUS = ["Cervi-001", "Cervi-002", "Lumi-001", "Lumi-002", "Calmi-001", "Calmi-002", "Cozy-001"]
// Order date and item SKUs. Two of them have two colours, so two item rows.
const SHIPMENTS: [string, string[]][] = [
  ["2026-10-05", ["Cervi-001"]],
  ["2026-10-06", ["Lumi-001", "Lumi-002"]],
  ["2026-12-09", ["Calmi-001", "Calmi-002"]],
  ["2026-12-21", ["Cervi-001", "Cervi-002"]],
]
// Invented rows, for the rights and the checks. The shipment of a bill or receipt is its place in SHIPMENTS.
const PRODUCTS = [
  ["Cervi-001", 10, 80, 200_000, 30_000, "Umum", 10, 50, 40, 40, false],
  ["Cervi-002", 1, 1, null, null, null, null, null, null, null, true],
]
const BILLS = [
  [0, "freight", "INV1", 3_000_000, "2026-12-22", null, "Antara", 2_500_000, true],
  [1, "freight", "INV2", 700_000, "2026-12-22", null, "Antara", 700_000, false],
  [2, "freight", "INV3", 400_000, "2026-12-29", null, "Antara", 300_000, true],
  [2, "packaging", null, 900_000, "2027-01-01", null, null, null, false],
  [3, "supplier", null, 20_000_000, "2026-12-21", "2026-12-21", null, null, false],
  [3, "packaging", null, 3_000_000, "2027-01-15", null, null, null, false],
]

if (!databaseUrl) {
  describe.skip("restock plan PostgreSQL integration", () => {
    it("requires an isolated TEST_RESTOCK_DATABASE_URL", () => {})
  })
} else {
  describe("restock plan PostgreSQL integration", () => {
    let db: Client
    let migration: string
    const shipmentIds: string[] = []

    beforeAll(async () => {
      db = new Client({ connectionString: databaseUrl })
      await db.connect()
      const existing = await db.query("select to_regclass('public.products') as products")
      if (existing.rows[0].products) throw new Error("Use an empty disposable database.")
      // Supabase hands every new table to these roles, so the migration has to take that back.
      await db.query(`
        CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
        CREATE TABLE products (sku text PRIMARY KEY);
        CREATE TABLE inventory_purchase_batches (
          id uuid PRIMARY KEY, entry_date date, total_amount numeric, order_date date NOT NULL,
          arrival_date date, restock_status text
        );
        CREATE TABLE inventory_purchase_batch_items (
          batch_id uuid NOT NULL REFERENCES inventory_purchase_batches(id) ON DELETE CASCADE,
          sku text NOT NULL, quantity integer, unit_cost numeric
        );
        CREATE TABLE product_pack_sizes (
          sku text NOT NULL REFERENCES products(sku) ON DELETE CASCADE, pack_size text NOT NULL, image_url text, UNIQUE (sku, pack_size)
        );
        -- As much of pg_cron as the schedule needs.
        CREATE SCHEMA cron;
        CREATE TABLE cron.job (jobname text, schedule text, command text);
        CREATE FUNCTION cron.schedule(text, text, text) RETURNS void LANGUAGE sql AS 'INSERT INTO cron.job VALUES ($1, $2, $3)';
        CREATE FUNCTION cron.unschedule(text) RETURNS void LANGUAGE sql AS 'DELETE FROM cron.job WHERE jobname = $1';
      `)
      for (const sku of SKUS) await db.query("insert into products values ($1)", [sku])
      for (const [orderDate, skus] of SHIPMENTS) {
        const id = randomUUID()
        shipmentIds.push(id)
        await db.query("insert into inventory_purchase_batches (id, order_date) values ($1,$2)", [id, orderDate])
        for (const sku of skus) {
          await db.query("insert into inventory_purchase_batch_items (batch_id, sku) values ($1,$2)", [id, sku])
        }
      }
      migration = await readFile("supabase/migrations/20261222000100_add_restock_plan.sql", "utf8")
    })
    afterAll(() => db?.end())

    /** Runs inside a transaction that is always undone. */
    async function undone(run: () => Promise<void>) {
      await db.query("BEGIN")
      try {
        await run()
      } finally {
        await db.query("ROLLBACK")
      }
    }
    async function asRole<T>(role: string, run: () => Promise<T>): Promise<T> {
      await db.query(`SET ROLE ${role}`)
      try {
        return await run()
      } finally {
        await db.query("RESET ROLE")
      }
    }
    const rows = async (sql: string, values?: unknown[]) => (await db.query(sql, values)).rows

    // These two have to run first: they need the tables not to exist yet.
    it("leaves nothing behind when the last insert fails", async () => {
      const broken = migration.replace("'supplier_closed', 0, false", "'closed', 0, false")
      expect(broken).not.toBe(migration)
      const statements = broken.replace(/--.*$/gm, "").split(";").map((sql) => sql.trim()).filter(Boolean)
      const sent: string[] = []
      // One at a time, as a tool that does not wrap the file sends them.
      const run = async () => {
        for (const sql of statements) {
          sent.push(sql)
          await db.query(sql)
        }
      }
      await expect(run()).rejects.toThrow(/violates check constraint/)
      expect(sent.at(-1)).toMatch(/^INSERT INTO restock_closures/)
      // What a dropped connection does.
      await db.query("ROLLBACK")
      expect(await rows("select tablename from pg_tables where tablename = any($1)", [TABLES])).toEqual([])
    })

    it("still applies to a shop without products and shipments", async () => {
      // Its own COMMIT would end the transaction that undoes this.
      const inside = migration.replace(/^(BEGIN|COMMIT);$/gm, "")
      await undone(async () => {
        await db.query("delete from inventory_purchase_batches")
        await db.query("delete from products")
        await db.query(inside)
        expect(await rows("select 1 from restock_plan_settings")).toHaveLength(1)
        expect(await rows("select 1 from restock_closures")).toHaveLength(6)
      })
      await db.query(migration)
    })

    it("is followed by the others, whose jobs are there once however often they run", async () => {
      const file = (name: string) => readFile(`supabase/migrations/${name}.sql`, "utf8")
      for (const name of ["20261222000150_add_forwarder_received_date", "20261222000160_add_cervi_case_image", "20261222000170_add_forwarder_tracking"]) {
        await db.query(await file(name))
      }
      for (let run = 0; run < 2; run++) {
        await db.query(await file("20261222000200_schedule_finance_pocket_sync"))
        await db.query(await file("20261222000210_schedule_forwarder_tracking"))
      }
      expect(await rows("select jobname, schedule from cron.job order by schedule")).toEqual([
        { jobname: "finance-pocket-sync", schedule: "0 23 * * *" }, { jobname: "forwarder-tracking", schedule: "10 23 * * *" },
      ])
    })

    it("starts without the shop's own figures, and takes rows from the server", async () => {
      for (const table of ["restock_plan_products", "restock_freight_rates", "restock_payments", "restock_tracking"]) {
        expect(await rows(`select * from ${table}`)).toEqual([])
      }
      await asRole("service_role", async () => {
        for (const product of PRODUCTS) {
          await db.query(
            `insert into restock_plan_products (sku, carton_size, min_quantity, supplier_cost, packaging_cost, freight_category,
               box_pieces, box_length_cm, box_width_cm, box_height_cm, ships_inside, costs_checked_on)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'2026-12-22')`, product)
        }
        await db.query("insert into restock_freight_rates (forwarder, category, rate_per_m3) values ('Antara', 'Umum', 3500000)")
        for (const [shipment, ...bill] of BILLS) {
          await db.query(
            `insert into restock_payments (batch_id, kind, invoice, amount, due_on, paid_on, forwarder, expected_amount, is_disputed)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [shipmentIds[Number(shipment)], ...bill])
        }
        for (const [receipt, shipment] of [["TEST1234", 2], ["TEST5678", 3]] as const) {
          await db.query("insert into restock_tracking (receipt, batch_id) values ($1,$2)", [receipt, shipmentIds[shipment]])
        }
      })
    })

    it("starts a receipt as not read yet", async () => {
      expect(await rows("select receipt, batch_id, forwarder, china_on, checked_at, problem from restock_tracking order by receipt")).toEqual(
        ([["TEST1234", 2], ["TEST5678", 3]] as const).map(([receipt, shipment]) =>
          ({ receipt, batch_id: shipmentIds[shipment], forwarder: "Antara", china_on: null, checked_at: null, problem: null })))
      // So "Check now" works from the first minute.
      expect(await rows("select receipt from restock_tracking where asked_at > now() - interval '1 year'")).toEqual([])
      expect(await rows("select id from inventory_purchase_batches where china_filled_on is not null")).toEqual([])
    })

    it("lets the tracking go with its shipment", async () => {
      await undone(async () => {
        await db.query("delete from inventory_purchase_batches where id = $1", [shipmentIds[2]])
        expect(await rows("select receipt from restock_tracking")).toEqual([{ receipt: "TEST5678" }])
      })
    })

    it("takes several receipts for a shipment, each number once", async () => {
      await undone(async () => {
        await db.query("insert into restock_tracking (receipt, batch_id, volume_m3, boxes) values ('TEST9999', $1, 0.15, '[]')", [shipmentIds[2]])
        await expect(db.query("insert into restock_tracking (receipt, batch_id) values ('TEST9999', $1)", [shipmentIds[3]])).rejects.toThrow(/unique/)
      })
    })

    it("gives the pillow case its picture, unless it has one", async () => {
      const add = await readFile("supabase/migrations/20261222000160_add_cervi_case_image.sql", "utf8")
      const pictures = () => rows("select sku, pack_size, image_url from product_pack_sizes order by sku, pack_size")
      await undone(async () => {
        await db.query("insert into product_pack_sizes values ('Cervi-001', 'single'), ('Cervi-002', 'bundle_2'), ('Cervi-002', 'single')")
        await db.query(add)
        expect(await pictures()).toEqual([
          { sku: "Cervi-001", pack_size: "single", image_url: null }, { sku: "Cervi-002", pack_size: "bundle_2", image_url: null },
          { sku: "Cervi-002", pack_size: "single", image_url: "/listings/cervi-002--single.webp" },
        ])
        await expect(access("public/listings/cervi-002--single.webp")).resolves.toBeUndefined()
        await db.query("update product_pack_sizes set image_url = '/own.webp' where pack_size = 'single'")
        await db.query(add)
        expect((await pictures())[2].image_url).toBe("/own.webp")
      })
    })

    it("seeds the one settings row", async () => {
      const seeded = await rows(`
        select share_percent, min_balance::int, target_days, lead_days, slow_lead_days, stop_days_before,
          next_transfer_on::text, transfer_every_days, manual_balance, manual_balance_on,
          default_forwarder, packaging_days, freight_days
        from restock_plan_settings`)
      expect(seeded).toEqual([{
        share_percent: 40, min_balance: 0, target_days: 60, lead_days: 41, slow_lead_days: 47, stop_days_before: 11,
        next_transfer_on: "2027-01-04", transfer_every_days: 14,
        manual_balance: null, manual_balance_on: null,
        default_forwarder: "Antara", packaging_days: 25, freight_days: 0,
      }])
    })

    it("seeds the six closures", async () => {
      const seeded = await rows(`
        select start_date::text, end_date::text, kind, uplift_percent, is_confirmed
        from restock_closures order by start_date`)
      expect(seeded.map((r) => Object.values(r))).toEqual([
        ["2027-01-28", "2027-02-21", "supplier_closed", 0, false],
        ["2027-02-08", "2027-03-09", "demand", 0, false],
        ["2027-03-09", "2027-03-15", "delivery_closed", 0, false],
        ["2027-04-03", "2027-04-05", "supplier_closed", 0, true],
        ["2027-05-01", "2027-05-05", "supplier_closed", 0, true],
        ["2027-10-01", "2027-10-07", "supplier_closed", 0, true],
      ])
    })

    it("gives the freight of the stored rates and boxes", async () => {
      const products = (await rows("select * from restock_plan_products")).map((row) => toFreightProduct(row, {}))
      const rates = (await rows("select * from restock_freight_rates")).map(toFreightRate)
      const cost = (...items: [string, number][]) =>
        freightCost(items.map(([sku, quantity]) => ({ sku, quantity })), "Antara", products, rates).amount
      expect([cost(["Cervi-001", 90]), cost(["Cervi-001", 85]), cost(["Cervi-001", 90], ["Cervi-002", 20]), cost(["Cervi-002", 20])])
        .toEqual([2_520_000, 2_520_000, 2_520_000, null])
    })

    it("lets signed-in users read every table and change none", async () => {
      const denied = (role: string, sql: string) =>
        expect(asRole(role, () => db.query(sql)), `${role}: ${sql}`).rejects.toThrow(/permission denied/)
      await asRole("service_role", () =>
        db.query(
          "insert into restock_balance_snapshots (read_at, source_updated_at, balance, income_through, expenses_through, share_percent, next_split_on, next_split_amount, cash_now) " +
            "values (now(), now(), -5, '2026-12-20', '2026-12-21', 37.5, '2027-01-01', 0, -1)"
        )
      )
      for (const table of TABLES) {
        expect((await asRole("authenticated", () => db.query(`select * from ${table}`))).rowCount).toBeGreaterThan(0)
        await denied("authenticated", `insert into ${table} default values`)
        await denied("authenticated", `delete from ${table}`)
        await denied("authenticated", `truncate ${table}`)
        await denied("anon", `select * from ${table}`)
        const [security] = await rows("select relrowsecurity from pg_class where oid = $1::regclass", [table])
        expect(security.relrowsecurity).toBe(true)
      }
      await denied("authenticated", "update restock_plan_settings set share_percent = 100")
    })

    it.each([
      "update restock_plan_products set min_quantity = 85 where sku = 'Cervi-001'",
      "update restock_plan_products set carton_size = 0",
      "update restock_plan_products set min_quantity = 0",
      "update restock_plan_products set supplier_cost = 0",
      "update restock_plan_products set packaging_cost = -1",
      "update restock_plan_products set box_pieces = 0 where sku = 'Cervi-001'",
      "update restock_plan_products set box_length_cm = 0 where sku = 'Cervi-001'",
      "update restock_plan_products set box_width_cm = 0 where sku = 'Cervi-001'",
      "update restock_plan_products set box_height_cm = 0 where sku = 'Cervi-001'",
      "update restock_plan_products set box_height_cm = null where sku = 'Cervi-001'",
      "update restock_plan_products set box_pieces = 10 where sku = 'Cervi-002'",
      "update restock_freight_rates set rate_per_m3 = 0",
      "insert into restock_freight_rates (forwarder, category, rate_per_m3) values ('Antara', 'Umum', 1)",
      "update restock_plan_settings set packaging_days = -1",
      "update restock_plan_settings set packaging_days = 181",
      "update restock_plan_settings set freight_days = -1",
      "update restock_plan_settings set freight_days = 181",
      "insert into restock_plan_settings (id) values (false)",
      "update restock_plan_settings set share_percent = 0",
      "update restock_plan_settings set share_percent = 101",
      "update restock_plan_settings set target_days = 13",
      "update restock_plan_settings set target_days = 181",
      "update restock_plan_settings set lead_days = 0",
      "update restock_plan_settings set lead_days = 181, slow_lead_days = 181",
      "update restock_plan_settings set slow_lead_days = 40",
      "update restock_plan_settings set slow_lead_days = 181",
      "update restock_plan_settings set stop_days_before = -1",
      "update restock_plan_settings set stop_days_before = 61",
      "update restock_plan_settings set transfer_every_days = 0",
      "update restock_plan_settings set transfer_every_days = 91",
      "update restock_plan_settings set manual_balance = 1",
      "update restock_plan_settings set manual_balance_on = '2026-12-22'",
      "update restock_closures set end_date = start_date - 1",
      "update restock_closures set kind = 'holiday'",
      "update restock_closures set uplift_percent = -1",
      "update restock_closures set uplift_percent = 501",
      "update restock_payments set kind = 'tax' where kind = 'supplier'",
      "update restock_payments set kind = 'packaging' where invoice = 'INV2'",
      "update restock_payments set forwarder = 'Antara' where kind = 'supplier'",
      "update restock_payments set expected_amount = 1 where kind = 'packaging'",
      "update restock_payments set is_disputed = true where kind = 'packaging'",
      "update restock_payments set boxes = '[]' where kind = 'supplier'",
      "update restock_payments set expected_amount = 0 where kind = 'freight'",
      "update restock_payments set amount = 0",
      "update restock_payments set invoice = 'INV1' where invoice = 'INV2'",
      "update restock_payments set in_balance_at = now() where paid_on is null",
      "update restock_payments set expense_ref = 'e1' where invoice = 'INV2'",
      "update restock_payments set pocket_tick = false where invoice = 'INV2'",
      "update restock_payments set paid_on = due_on, expense_ref = 'e1'",
      "update restock_tracking set receipt = 'test1234' where receipt = 'TEST1234'",
      "update restock_tracking set receipt = 'TEST1' where receipt = 'TEST1234'",
      "update restock_tracking set cartons = 0",
      "update restock_tracking set volume_m3 = 0",
    ])("rejects: %s", async (sql) => {
      await expect(db.query(sql)).rejects.toThrow(/violates (check|unique) constraint/)
    })

    it("accepts an overdrawn manual balance and a cleared payment", async () => {
      await undone(async () => {
        await db.query("update restock_plan_settings set manual_balance = -1, manual_balance_on = '2026-12-22'")
        await db.query(
          "update restock_payments set paid_on = due_on, in_balance_at = now() where invoice = 'INV2'"
        )
        // Finance's balance has marks of its own.
        await db.query("update restock_payments set paid_on = due_on, expense_ref = '2026-12-23|Inventory' where invoice = 'INV1'")
        await db.query("update restock_payments set paid_on = due_on, pocket_tick = false where invoice = 'INV3'")
      })
    })

    const reading: Record<string, string> = {
      read_at: "'2026-12-23'", source_updated_at: "'2026-12-23'", balance: "1", income_through: "'2026-12-21'", expenses_through: "'2026-12-22'",
      share_percent: "40", next_split_on: "'2027-01-01'", next_split_amount: "1", cash_now: "1",
    }
    const insertReading = (values: Record<string, string>) =>
      db.query(`insert into restock_balance_snapshots (${Object.keys(values).join()}) values (${Object.values(values).join()})`)

    it("needs every part of a balance reading", async () => {
      for (const missing of Object.keys(reading)) {
        const given = Object.fromEntries(Object.entries(reading).filter(([column]) => column !== missing))
        await expect(insertReading(given), missing).rejects.toThrow(/violates not-null constraint/)
      }
    })

    it("takes a reading as after finance's last upload and settings unless it says otherwise", async () => {
      await undone(async () => {
        await db.query("delete from restock_balance_snapshots")
        await insertReading(reading)
        await insertReading({ ...reading, is_before_upload: "true", is_before_settings: "true" })
        expect(await rows("select is_before_upload, is_before_settings from restock_balance_snapshots order by id")).toEqual([
          { is_before_upload: false, is_before_settings: false }, { is_before_upload: true, is_before_settings: true },
        ])
      })
      for (const mark of ["is_before_upload", "is_before_settings"]) {
        await expect(insertReading({ ...reading, [mark]: "null" }), mark).rejects.toThrow(/violates not-null constraint/)
      }
    })

    it("takes a share above 0 and up to 100, also half percents", async () => {
      for (const share_percent of ["0", "-1", "100.01"]) {
        await expect(insertReading({ ...reading, share_percent }), share_percent).rejects.toThrow(/violates check constraint/)
      }
      await undone(async () => {
        for (const share_percent of ["37.5", "100"]) await insertReading({ ...reading, share_percent })
      })
    })

    it("deletes a shipment's payments with it", async () => {
      await undone(async () => {
        await db.query("delete from inventory_purchase_batches where id = $1", [shipmentIds[2]])
        expect(await rows("select 1 from restock_payments where batch_id = $1", [shipmentIds[2]])).toHaveLength(0)
        expect(await rows("select 1 from restock_payments")).toHaveLength(4)
      })
    })

    describe("the China warehouse date", () => {
      const file = (name: string) => readFile(`supabase/migrations/${name}.sql`, "utf8")
      const [waiting, received] = [randomUUID(), randomUUID()]
      const dates = () => rows(`
        select restock_status, order_date::text, arrival_date::text, forwarder_received_date::text
        from inventory_purchase_batches order by order_date`).then((found) => found.map((row) => Object.values(row)))

      // The functions of the live database that edit and receive a shipment, in a schema of their own.
      beforeAll(async () => {
        await db.query(`
          CREATE SCHEMA shipping; SET search_path TO shipping;
          CREATE TABLE finance_accounts (id uuid PRIMARY KEY);
          CREATE TABLE finance_categories (id uuid, kind text, is_active boolean, sort_order int, created_at timestamptz);
          CREATE TABLE finance_entries (id uuid PRIMARY KEY);
          CREATE TABLE inventory_purchase_batches (
            id uuid PRIMARY KEY, entry_date date NOT NULL, vendor text, account_id uuid, finance_entry_id uuid,
            total_amount numeric NOT NULL, notes text, created_by uuid, created_at timestamptz NOT NULL DEFAULT now()
          );
          CREATE TABLE inventory_purchase_batch_items (batch_id uuid, sku text, quantity int, unit_cost numeric, total_cost numeric);
          CREATE TABLE inventory_ledger (entry_date date, sku text, movement_type text, quantity int, reference text, created_by uuid);
          CREATE TABLE changelog_entries (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(), logged_at timestamptz, area text, source text, action_summary text,
            entity_type text, entity_id text, entity_label text, notes text, created_by uuid
          );
          CREATE TABLE changelog_items (entry_id uuid, field_name text, old_value text, new_value text, display_order int);
        `)
        await db.query(await file("20260331_add_restock_tracking"))
        await db.query(await file("20260331_process_restock_arrival_with_changelog"))
        await db.query(await file("20260914_edit_delete_in_transit_restock"))
        for (const id of [waiting, received]) {
          await db.query(
            `insert into inventory_purchase_batches (id, entry_date, total_amount, restock_status, shipping_mode)
             values ($1, $2, 1, 'in_transit', 'sea')`, [id, id === waiting ? "2026-12-01" : "2026-10-01"])
          await db.query("insert into inventory_purchase_batch_items values ($1, 'Cervi-001', 10, 1, 10)", [id])
        }
        // One arrived before the column was there.
        await db.query("select process_inventory_purchase_arrival($1, '2026-11-10')", [received])
        await db.query(await file("20261222000150_add_forwarder_received_date"))
      })
      afterAll(() => db.query("RESET search_path"))

      it("starts empty and leaves the shipments as they were", async () => {
        expect(await dates()).toEqual([["arrived", "2026-10-01", "2026-11-10", null], ["in_transit", "2026-12-01", null, null]])
      })

      it("receives a shipment without it, and with one that cannot be right", async () => {
        for (const day of [null, "2027-05-01"]) {
          await undone(async () => {
            await db.query("update inventory_purchase_batches set forwarder_received_date = $1 where id = $2", [day, waiting])
            await db.query("select process_inventory_purchase_arrival($1, '2027-01-10')", [waiting])
            expect((await dates())[1]).toEqual(["arrived", "2026-12-01", "2027-01-10", day])
          })
        }
      })

      it("stays when the shipment is edited and then received", async () => {
        await undone(async () => {
          await db.query("update inventory_purchase_batches set forwarder_received_date = '2026-12-10' where id = $1", [waiting])
          await db.query("select update_inventory_purchase_restock($1, '2026-12-02', 'air', null, 'New', null, $2)", [
            waiting, JSON.stringify([{ sku: "Cervi-001", quantity: 20, unit_cost: 2 }]),
          ])
          await db.query("select process_inventory_purchase_arrival($1, '2027-01-10')", [waiting])
          expect((await dates())[1]).toEqual(["arrived", "2026-12-02", "2027-01-10", "2026-12-10"])
          expect(await rows("select quantity from inventory_ledger where entry_date = '2027-01-10'")).toEqual([{ quantity: 20 }])
        })
      })
    })
  })
}
