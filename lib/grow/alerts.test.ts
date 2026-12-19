import type { SupabaseClient } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { sendMorningDigest, sendPaceAlerts, sendUnclearOffers } from "./alerts"
import { addDays } from "./dates"
import { fakeSupabase } from "./test-helpers"

const TODAY = "2026-12-15" // a Tuesday
const HOUR = 3_600_000

/** A good morning: every daily part, and the hourly read at 07:20. */
const okRuns = (date: string) =>
  ["ads", "listings", "reviews", "buyers", "offers", "extras", "vouchers", "ads_hourly"].map((part, i) => ({
    id: i + 1, part, run_date: date, status: "ok", message: null, started_at: `${date}T00:20:00Z`,
  }))

function setup(overrides: Record<string, Record<string, unknown>[]> = {}, startedAt = "2026-12-15T07:20:00Z") {
  let now = new Date(startedAt)
  const tables: Record<string, Record<string, unknown>[]> = {
    products: [{ sku: "Lumi-001", is_bundle: false, cost_per_unit: 1 }],
    shopee_listing_map: [{ item_id: 10, model_id: 1, sku: "Lumi-001" }],
    shopee_ad_campaigns: [],
    shopee_ad_daily: [],
    shopee_ad_shop_daily: Array.from({ length: 7 }, (_, i) => ({ date: addDays(TODAY, -i - 1), spend: 100_000 })),
    shopee_ad_balance: [{ read_at: "2026-12-15T07:20:00Z", balance: 9_000_000, auto_top_up: null }],
    shopee_reviews: [],
    shopee_model_prices: [],
    shopee_discounts: [], shopee_flash_sales: [], shopee_flash_settings: [], shopee_flash_runs: [],
    shopee_boost_settings: [], shopee_boost_runs: [],
    stock_on_hand: [],
    bundle_compositions: [],
    grow_settings: [],
    shopee_insight_runs: okRuns(TODAY),
    shopee_vouchers: [],
    shopee_bundles: [],
    grow_alerts: [],
    ...overrides,
  }
  const claim = ({ p_key, p_quiet_hours }: { p_key: string; p_quiet_hours: number | null }) => {
    const existing = tables.grow_alerts.find((row) => row.key === p_key) as { sent_at: number } | undefined
    if (!existing) return tables.grow_alerts.push({ key: p_key, sent_at: now.getTime() }) > 0
    if (p_quiet_hours === null || existing.sent_at >= now.getTime() - p_quiet_hours * HOUR) return false
    existing.sent_at = now.getTime()
    return true
  }
  const emails: { to: string[]; subject: string; html: string }[] = []
  const mail = { broken: false }
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    if (mail.broken) return new Response("down", { status: 500 })
    emails.push(JSON.parse(String(init.body)))
    return new Response("{}")
  }) as typeof fetch
  const supabase = {
    ...fakeSupabase(tables, { rpc: { claim_grow_alert: claim } }),
    auth: { admin: { listUsers: async () => ({ data: { users: [{ email: "owner@example.test" }] }, error: null }) } },
  } as unknown as SupabaseClient
  return {
    deps: { supabase, now: () => now, fetchImpl },
    emails,
    mail,
    tables,
    later: (hours: number) => {
      now = new Date(now.getTime() + hours * HOUR)
    },
  }
}

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "resend_key")
  vi.stubEnv("EMAIL_FROM", "Sheepie <dashboard@example.test>")
})
afterEach(() => vi.unstubAllEnvs())

const lowBalance = { shopee_ad_balance: [{ read_at: "2026-12-15T07:20:00Z", balance: 320_000, auto_top_up: null }] }
const campaign = (id: number, extra = {}) => ({
  campaign_id: id, item_ids: [10], name: `Eye mask ${id}`, status: "ongoing", daily_budget: 150_000, ...extra,
})
const spentToday = (id: number, spend: number) => ({ campaign_id: id, date: TODAY, spend, clicks: 0, direct_orders: 0 })

describe("sendPaceAlerts", () => {
  it("sends nothing when the balance is fine", async () => {
    const { deps, emails } = setup()
    expect(await sendPaceAlerts(deps)).toEqual({ sent: [] })
    expect(emails).toEqual([])
  })

  it("emails once about a low balance, then again after a day", async () => {
    const { deps, emails, later } = setup(lowBalance)
    expect(await sendPaceAlerts(deps)).toEqual({ sent: ["ad_balance"] })
    expect(emails[0].subject).toBe("Sheepie: Shopee ad balance lasts about 3 days")
    expect(emails[0].html).toContain("https://dashboard.sheepiesleep.com/grow?tab=ads")
    later(23)
    expect(await sendPaceAlerts(deps)).toEqual({ sent: [] })
    later(2)
    expect(await sendPaceAlerts(deps)).toEqual({ sent: ["ad_balance"] })
  })

  it("emails once a day per campaign that used its budget early", async () => {
    const { deps, emails } = setup({
      shopee_ad_campaigns: [campaign(1), campaign(2), campaign(3)],
      shopee_ad_daily: [spentToday(1, 149_000), spentToday(2, 90_000), spentToday(3, 150_000)],
    })
    expect(await sendPaceAlerts(deps)).toEqual({ sent: [`budget:1:${TODAY}`, `budget:3:${TODAY}`] })
    // 14:20 in Jakarta, so the budget was gone by 15:00.
    expect(emails.map((e) => e.subject)).toEqual([
      "Sheepie: Eye mask 1 used its budget by 15:00",
      "Sheepie: Eye mask 3 used its budget by 15:00",
    ])
    expect(await sendPaceAlerts(deps)).toEqual({ sent: [] })
  })

  it("tries again next time when the email could not be sent", async () => {
    const { deps, emails, mail, tables } = setup(lowBalance)
    mail.broken = true
    await expect(sendPaceAlerts(deps)).rejects.toThrow(/Resend failed/)
    expect(tables.grow_alerts).toEqual([])
    mail.broken = false
    expect(await sendPaceAlerts(deps)).toEqual({ sent: ["ad_balance"] })
    expect(emails).toHaveLength(1)
  })
})

const review = (id: number, created_at: string, extra = {}) => ({
  comment_id: id, item_id: 10, model_id: null, stars: 2, body: "Talinya longgar", created_at, ...extra,
})

describe("sendMorningDigest", () => {
  const MORNING = "2026-12-15T01:00:00Z"

  it("sends nothing when there is nothing to check", async () => {
    const { deps, emails } = setup({}, MORNING)
    expect(await sendMorningDigest(deps)).toEqual({ sent: false, items: 0 })
    expect(emails).toEqual([])
  })

  it("reports new low reviews, not old ones or good ones", async () => {
    const { deps, emails } = setup(
      {
        shopee_reviews: [
          review(1, "2026-10-16T01:00:00Z", { body: "from long ago" }),
          review(2, "2026-12-14T01:00:00Z"),
          review(3, "2026-12-14T01:00:00Z", { stars: 5, body: "Bagus" }),
        ],
      },
      MORNING
    )
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
    expect(emails[0].subject).toBe("Sheepie this morning: 1 thing to check")
    expect(emails[0].html).toContain("LumiCloud eye mask")
    expect(emails[0].html).toContain("Talinya longgar")
    expect(emails[0].html).not.toContain("from long ago")
    expect(await sendMorningDigest(deps)).toEqual({ sent: false, items: 0 })
  })

  describe("daily flash sales", () => {
    const item = (modelId: number, label: string, result: string, reason: string | null) => ({
      itemId: 1, modelId, label, basePrice: 218_000, flashPrice: 217_900, stock: 1, result, reason, left: null,
    })
    const session = (timeslotId: number, startAt: string, extra: Record<string, unknown> = {}) => ({
      timeslot_id: timeslotId, flash_sale_id: 900 + timeslotId, start_at: startAt, end_at: "2026-12-16T11:00:00Z", state: "booked",
      items: [item(1, "Earplug", "on", null), item(2, "Eye mask Apricot", "refused", "already in add on deal")],
      clicks: null, reminders: null, message: null, ...extra,
    })
    const on = [{ enabled: true, model_ids: [1, 2], off_amount: 100, stock: 1 }]

    it("names an option Shopee refused once a week, and a slot that was not booked", async () => {
      const { deps, emails } = setup(
        {
          shopee_flash_settings: on,
          shopee_flash_sales: [
            session(1, "2026-12-15T05:00:00Z"),
            session(2, "2026-12-15T11:00:00Z"),
            session(3, "2026-12-15T17:00:00Z", { state: "failed", items: [], message: "Shopee said: This time slot is full" }),
            // Too far ahead to be news yet.
            session(4, "2026-12-17T05:00:00Z", { items: [item(3, "Pillow", "refused", "too expensive")] }),
          ],
        },
        MORNING
      )
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 2 })
      expect(emails[0].html).toContain("Flash sale: Eye mask Apricot was not put in. already in add on deal")
      expect(emails[0].html).toContain("Shopee said: This time slot is full")
      expect(emails[0].html).not.toContain("Pillow")
    })

    it("says when the hourly booking failed three times in a row", async () => {
      const run = (id: number, status: string) => ({ id, started_at: `2026-12-15T0${id}:00:00Z`, finished_at: null, status, message: "Shopee is not connected right now." })
      const { deps, emails } = setup({ shopee_flash_settings: on, shopee_flash_runs: [run(1, "ok"), run(2, "failed"), run(3, "failed"), run(4, "failed")] }, MORNING)
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
      expect(emails[0].html).toContain("Daily flash sales: the hourly booking failed 3 times in a row (Shopee is not connected right now.)")
    })

    it("still sends the other news when the flash sale check breaks", async () => {
      const { deps, tables, emails } = setup({ shopee_reviews: [review(1, "2026-12-14T01:00:00Z")] }, MORNING)
      delete (tables as Record<string, unknown>).shopee_flash_settings
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 2 })
      expect(emails[0].html).toContain("Daily flash sales: the check failed")
    })

    it("says nothing while switched off", async () => {
      const { deps } = setup({ shopee_flash_sales: [session(1, "2026-12-15T05:00:00Z")] }, MORNING)
      expect(await sendMorningDigest(deps)).toEqual({ sent: false, items: 0 })
    })
  })

  describe("auto boost", () => {
    const on = [{ enabled: true, item_ids: [40426532493] }]
    const run = (id: number, status: string) => ({
      id, started_at: `2026-12-15T0${id}:05:00Z`, finished_at: `2026-12-15T0${id}:05:09Z`, status, boosted: [], refused: [], message: "Shopee did not boost 1 listing: boost limit reached",
    })

    it("says when boosting failed three times in a row", async () => {
      const { deps, emails } = setup({ shopee_boost_settings: on, shopee_boost_runs: [run(1, "ok"), run(2, "failed"), run(3, "failed"), run(4, "failed")] }, MORNING)
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
      expect(emails[0].html).toContain("Auto boost: boosting failed 3 times in a row (Shopee did not boost 1 listing: boost limit reached)")
    })

    it("names a listing Shopee refused three runs in a row, once a day", async () => {
      const refusedRun = (id: number) => ({ ...run(id, "ok"), refused: [{ itemId: 55952823103, reason: "item is not eligible" }] })
      const both = [{ enabled: true, item_ids: [40426532493, 55952823103] }]
      const { deps, emails } = setup({ shopee_boost_settings: both, shopee_boost_runs: [refusedRun(1), refusedRun(2), refusedRun(3)] }, MORNING)
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
      expect(emails[0].html).toContain("Auto boost: Shopee refused LumiCloud Eye Mask 3 times in a row (item is not eligible)")
      expect(await sendMorningDigest(deps)).toEqual({ sent: false, items: 0 })
    })

    it("says nothing after fewer failures, or while switched off", async () => {
      expect(await sendMorningDigest(setup({ shopee_boost_settings: on, shopee_boost_runs: [run(1, "ok"), run(2, "failed")] }, MORNING).deps)).toEqual({ sent: false, items: 0 })
      const off = [{ enabled: false, item_ids: [40426532493] }]
      const runs = [run(2, "failed"), run(3, "failed"), run(4, "failed")]
      expect(await sendMorningDigest(setup({ shopee_boost_settings: off, shopee_boost_runs: runs }, MORNING).deps)).toEqual({ sent: false, items: 0 })
    })

    it("still sends the other news when the boost check breaks", async () => {
      const { deps, tables, emails } = setup({ shopee_reviews: [review(1, "2026-12-14T01:00:00Z")] }, MORNING)
      delete (tables as Record<string, unknown>).shopee_boost_settings
      expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 2 })
      expect(emails[0].html).toContain("Auto boost: the check failed")
    })
  })

  it("escapes what reviewers write", async () => {
    const { deps, emails } = setup(
      { shopee_reviews: [review(1, "2026-12-14T01:00:00Z", { body: "<script>alert(1)</script>" })] },
      MORNING
    )
    await sendMorningDigest(deps)
    expect(emails[0].html).toContain("&lt;script&gt;")
    expect(emails[0].html).not.toContain("<script>")
  })

  it("puts everything in one email", async () => {
    const days = Array.from({ length: 35 }, (_, i) => ({
      campaign_id: 1, date: addDays(TODAY, -35 + i), spend: 1, clicks: 50, direct_orders: i < 28 ? 2 : 0,
    }))
    const { deps, emails } = setup(
      {
        shopee_ad_campaigns: [campaign(1)],
        shopee_ad_daily: days,
        shopee_reviews: [review(1, "2026-12-14T01:00:00Z")],
        shopee_insight_runs: [
          { id: 0, part: "ads", run_date: TODAY, status: "failed", message: "first try", started_at: `${TODAY}T00:00:00Z` },
          ...okRuns(TODAY).filter(({ part }) => part !== "reviews" && part !== "buyers"),
          { id: 9, part: "reviews", run_date: TODAY, status: "failed", message: "Shopee is down", started_at: `${TODAY}T00:00:00Z` },
        ],
      },
      MORNING
    )
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 4 })
    expect(emails).toHaveLength(1)
    const { subject, html } = emails[0]
    expect(subject).toBe("Sheepie this morning: 4 things to check")
    expect(html).toContain("4% to 0%")
    expect(html).toContain("Shopee is down")
    expect(html).toContain("did not run today")
    expect(html).not.toContain("first try")
    expect(html).toContain("https://dashboard.sheepiesleep.com/grow?tab=listings")
  })

  it("expects the weekly keywords only on a Monday", async () => {
    const monday = "2026-12-14"
    const { deps, emails } = setup({ shopee_insight_runs: okRuns(monday) }, "2026-12-14T01:00:00Z")
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
    expect(emails[0].html).toContain("Keywords")
  })

  it("says when the hourly ad check has stopped, because the urgent emails depend on it", async () => {
    const hourly = (hour: string, status: string, id: number) => ({
      id, part: "ads_hourly", run_date: TODAY, status, message: status === "ok" ? null : "Shopee is down", started_at: `${hour}:20:00Z`,
    })
    const daily = okRuns(TODAY).filter(({ part }) => part !== "ads_hourly")
    const { deps, emails } = setup(
      { shopee_insight_runs: [...daily, hourly("2026-12-14T18", "ok", 10), hourly("2026-12-15T00", "failed", 11)] },
      MORNING
    )
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
    expect(emails[0].html).toContain("Hourly ad check: Shopee is down")
    expect(emails[0].html).toContain("ad balance and budget emails")
  })

  it("accepts one missed hourly check", async () => {
    const runs = okRuns(TODAY).map((run) => (run.part === "ads_hourly" ? { ...run, started_at: "2026-12-14T23:20:00Z" } : run))
    const { deps } = setup({ shopee_insight_runs: runs }, MORNING)
    expect(await sendMorningDigest(deps)).toEqual({ sent: false, items: 0 })
  })

  it("keeps every item for next time when the email could not be sent", async () => {
    const { deps, mail, tables } = setup({ shopee_reviews: [review(1, "2026-12-14T01:00:00Z"), review(2, "2026-12-14T02:00:00Z")] }, MORNING)
    mail.broken = true
    await expect(sendMorningDigest(deps)).rejects.toThrow(/Resend failed/)
    expect(tables.grow_alerts).toEqual([])
    mail.broken = false
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 2 })
  })

  it("loses nothing when the database fails halfway", async () => {
    const { deps, tables } = setup({ shopee_reviews: [review(1, "2026-12-14T01:00:00Z"), review(2, "2026-12-14T02:00:00Z")] }, MORNING)
    const rpc = deps.supabase.rpc.bind(deps.supabase)
    let calls = 0
    deps.supabase.rpc = ((...args: Parameters<typeof rpc>) =>
      ++calls === 2 ? Promise.resolve({ data: null, error: { message: "connection lost" } }) : rpc(...args)) as typeof rpc
    await expect(sendMorningDigest(deps)).rejects.toThrow("connection lost")
    expect(tables.grow_alerts).toEqual([])
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 2 })
  })
})

describe("offers in the morning email", () => {
  const price = (model_id: number, current_price: number, read_at = `${TODAY}T00:31:00Z`) => ({
    item_id: 10, model_id, original_price: 289_000, current_price, stock: 5, read_at,
  })
  const packs = (read_at?: string) => ({
    shopee_listing_map: [
      { item_id: 10, model_id: 1, sku: "Lumi-001", pack_size: "single" },
      { item_id: 10, model_id: 2, sku: "Lumi-001", pack_size: "bundle_2" },
    ],
    shopee_model_prices: [price(1, 218_000, read_at), price(2, 578_000, read_at)],
  })

  it("says which offers need a look, once a week while it lasts", async () => {
    const { deps, emails, later, tables } = setup(packs(), "2026-12-15T01:00:00Z")
    expect(await sendMorningDigest(deps)).toEqual({ sent: true, items: 1 })
    expect(emails[0].html).toContain("<h3>Prices and discounts to check</h3>")
    expect(emails[0].html).toContain("packs cost more than buying singles")
    expect(emails[0].html).toContain("/grow?tab=offers")
    later(24)
    tables.shopee_model_prices.forEach((row) => (row.read_at = "2026-12-16T00:31:00Z"))
    tables.shopee_insight_runs = okRuns("2026-12-16")
    expect((await sendMorningDigest(deps)).sent).toBe(false)
  })

  it("says the offers were not read instead of passing off an old reading as today's", async () => {
    const { deps, emails } = setup(
      { ...packs("2026-12-13T22:31:00Z"), shopee_insight_runs: okRuns(TODAY).filter(({ part }) => part !== "offers") },
      "2026-12-15T01:00:00Z"
    )
    expect((await sendMorningDigest(deps)).items).toBe(1)
    expect(emails[0].html).toContain("Prices and discounts: it did not run today")
    expect(emails[0].html).not.toContain("packs cost more")
  })

  it("still sends the rest when the offers cannot be loaded", async () => {
    const { deps, emails, tables } = setup({
      shopee_reviews: [{ comment_id: 1, item_id: 10, stars: 1, body: "bad", created_at: "2026-12-14T10:00:00Z" }],
    }, "2026-12-15T01:00:00Z")
    delete (tables as Record<string, unknown>).shopee_model_prices
    expect((await sendMorningDigest(deps)).items).toBe(2)
    expect(emails[0].html).toContain("Prices and discounts: ")
  })
})

describe("sendUnclearOffers", () => {
  const offer = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: `Offer <${id}>`, state: "unclear", created_at: "2026-12-15T07:00:00Z", start_at: "2026-12-15T08:05:00Z", end_at: "2026-12-30T00:00:00Z", ...extra,
  })

  it("emails about offers nobody can be sure of, before they start", async () => {
    const { deps, emails, later } = setup({
      shopee_extras_offers: [
        offer("a"),
        offer("cut-off", { state: "sending", created_at: "2026-12-15T07:10:00Z" }),
        offer("busy", { state: "sending", created_at: "2026-12-15T07:19:00Z" }),
        offer("fine", { state: "live" }),
        offer("over", { end_at: "2026-12-15T07:00:00Z" }),
      ],
    })
    expect(await sendUnclearOffers(deps)).toEqual({ sent: ["extras_unclear:a", "extras_unclear:cut-off"] })
    expect(emails[0].subject).toBe("Sheepie: check the offer Offer <a> in Shopee")
    expect(emails[0].html).toContain("Offer &lt;a&gt;")
    expect(emails[0].html).toContain("15 Dec, 15:05")
    expect(emails[0].html).toContain("tab=offers")
    later(0.01)
    expect(await sendUnclearOffers(deps)).toEqual({ sent: [] })
    later(25)
    expect((await sendUnclearOffers(deps)).sent).toContain("extras_unclear:a")
  })

  it("emails about vouchers too", async () => {
    const { deps, emails } = setup({ shopee_extras_offers: [], shopee_vouchers: [offer("v"), offer("fine", { state: "live" })] })
    expect(await sendUnclearOffers(deps)).toEqual({ sent: ["voucher_unclear:v"] })
    expect(emails[0].subject).toBe("Sheepie: check the voucher Offer <v> in Shopee")
    expect(emails[0].html).toContain("with the wrong discount")
  })

  it("emails about bundles too", async () => {
    const { deps, emails } = setup({ shopee_extras_offers: [], shopee_bundles: [offer("b"), offer("fine", { state: "live" })] })
    expect(await sendUnclearOffers(deps)).toEqual({ sent: ["bundle_unclear:b"] })
    expect(emails[0].subject).toBe("Sheepie: check the bundle Offer <b> in Shopee")
  })
})
