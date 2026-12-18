import { describe, expect, it } from "vitest"

import type { FlashItem } from "@/lib/grow/flash-sales"
import { createFlashClient, FLASH_PATHS } from "./client"

const auth = { shopId: 1, accessToken: "tok" }
const PREFIX = "/api/v2/shop_flash_sale/"

function setup(answers: Record<string, unknown>) {
  const sent: { method: string; path: string; params?: Record<string, string | number>; body?: unknown }[] = []
  const request = async (method: "GET" | "POST", path: string, _auth: unknown, options: { params?: Record<string, string | number>; body?: unknown } = {}) => {
    const name = path.replace(PREFIX, "")
    sent.push({ method, path: name, ...options })
    const answer = answers[name]
    return { response: typeof answer === "function" ? answer(options) : answer } as Record<string, unknown>
  }
  return { sent, client: createFlashClient({ request }, auth) }
}

const item = (extra: Partial<FlashItem> = {}): FlashItem => ({
  itemId: 40426532493, modelId: 307549315765, label: "Earplug", basePrice: 88_000, flashPrice: 87_900, stock: 1, result: "on", reason: null, left: null, ...extra,
})
const APRICOT = item({ itemId: 55952823103, modelId: 292953005422, basePrice: 218_000, flashPrice: 217_900 })
const BLUE = item({ itemId: 55952823103, modelId: 292953005431, basePrice: 218_000, flashPrice: 217_900 })

describe("flash sale client", () => {
  it("can only reach the shop's own flash sales", async () => {
    expect([...FLASH_PATHS].sort()).toEqual([
      "add_shop_flash_sale_items", "create_shop_flash_sale", "delete_shop_flash_sale", "get_item_criteria", "get_shop_flash_sale_items",
      "get_shop_flash_sale_list", "get_time_slot_id", "update_shop_flash_sale", "update_shop_flash_sale_items",
    ])
  })

  it("reads the slots between two times", async () => {
    const { sent, client } = setup({ get_time_slot_id: [{ timeslot_id: 7, start_time: 1797588000, end_time: 1797609600 }] })
    const slots = await client.slots(new Date(1797580000_000), new Date(1797700000_000))
    expect(slots).toEqual([{ timeslotId: 7, start: new Date(1797588000_000), end: new Date(1797609600_000) }])
    expect(sent[0]).toEqual({ method: "GET", path: "get_time_slot_id", params: { start_time: 1797580000, end_time: 1797700000 } })
  })

  it("takes Shopee's minimum discount for the shop's categories", async () => {
    const { client } = setup({
      get_item_criteria: {
        criteria: [{ criteria_id: 1, min_discount: 5 }, { criteria_id: 2, min_discount: 50 }, { criteria_id: 3, min_discount: -1 }],
        pair_ids: [{ criteria_id: 1, category_list: [{ category_id: 100 }] }, { criteria_id: 2, category_list: [] }, { criteria_id: 3, category_list: [{ category_id: 101 }] }],
      },
    })
    expect(await client.minDiscountPercent()).toBe(5)
  })

  it("makes a session for a slot", async () => {
    const { sent, client } = setup({ create_shop_flash_sale: { timeslot_id: 7, flash_sale_id: 900, status: 1 } })
    expect(await client.create(7)).toBe(900)
    expect(sent[0]).toEqual({ method: "POST", path: "create_shop_flash_sale", body: { timeslot_id: 7 } })
  })

  it("refuses an answer without a session", async () => {
    const { client } = setup({ create_shop_flash_sale: {} })
    await expect(client.create(7)).rejects.toThrow("Shopee made a flash sale without saying which")
  })

  it("adds the options that are on, one entry per listing, one per buyer", async () => {
    const { sent, client } = setup({ add_shop_flash_sale_items: { failed_items: [] } })
    expect(await client.add(900, [item(), APRICOT, BLUE, item({ modelId: 1, result: "left_out" })])).toEqual([])
    expect(sent[0]).toEqual({
      method: "POST",
      path: "add_shop_flash_sale_items",
      body: {
        flash_sale_id: 900,
        items: [
          { item_id: 40426532493, purchase_limit: 1, models: [{ model_id: 307549315765, input_promo_price: 87_900, stock: 1 }] },
          {
            item_id: 55952823103,
            purchase_limit: 1,
            models: [
              { model_id: 292953005422, input_promo_price: 217_900, stock: 1 },
              { model_id: 292953005431, input_promo_price: 217_900, stock: 1 },
            ],
          },
        ],
      },
    })
  })

  it("sends nothing when no option is on", async () => {
    const { sent, client } = setup({})
    expect(await client.add(900, [item({ result: "left_out" })])).toEqual([])
    expect(sent).toEqual([])
  })

  it("returns what Shopee refused, with its reason", async () => {
    const { client } = setup({
      add_shop_flash_sale_items: {
        failed_items: [
          { item_id: 55952823103, model_id: 292953005422, err_code: 1, err_msg: "already in add on deal" },
          { item_id: 55952823103, model_id: 292953005431, err_code: 2, err_msg: "", unqualified_conditions: [{ unqualified_code: 9, unqualified_msg: "price not lowest in 7 days" }] },
        ],
      },
    })
    expect(await client.add(900, [APRICOT, BLUE])).toEqual([
      { modelId: 292953005422, reason: "already in add on deal" },
      { modelId: 292953005431, reason: "price not lowest in 7 days" },
    ])
  })

  it("reads back each option's price, stock and state, page by page", async () => {
    const model = (n: number, extra: Record<string, unknown> = {}) => ({ item_id: 1, model_id: n, status: 1, input_promotion_price: 87_900, campaign_stock: 1, ...extra })
    const first = Array.from({ length: 100 }, (_, n) => model(n))
    const { sent, client } = setup({
      get_shop_flash_sale_items: ({ params }: { params: { offset: number } }) =>
        params.offset === 0 ? { total_count: 102, models: first } : { total_count: 102, models: [model(100, { status: "4", reject_reason: "rejected by Shopee" }), model(101, { status: 0 })] },
    })
    const read = await client.read(900)
    expect(read).toHaveLength(102)
    expect(read[0]).toEqual({ modelId: 0, price: 87_900, stock: 1, on: true, reason: null })
    expect(read[100]).toEqual({ modelId: 100, price: 87_900, stock: 1, on: false, reason: "rejected by Shopee" })
    expect(read[101].on).toBe(false)
    expect(sent.map((call) => call.params)).toEqual([
      { flash_sale_id: 900, offset: 0, limit: 100 },
      { flash_sale_id: 900, offset: 100, limit: 100 },
    ])
  })

  it("lists every session between two times with its clicks and reminders", async () => {
    const session = (n: number) => ({
      flash_sale_id: n, timeslot_id: n + 1, status: 1, type: 1, start_time: 1797588000, end_time: 1797609600, click_count: 3, remindme_count: 2,
    })
    const { sent, client } = setup({
      get_shop_flash_sale_list: ({ params }: { params: { offset: number } }) =>
        params.offset === 0 ? { total_count: 101, flash_sale_list: Array.from({ length: 100 }, (_, n) => session(n)) } : { total_count: 101, flash_sale_list: [session(100)] },
    })
    const list = await client.list(new Date(1797580000_000), new Date(1797700000_000))
    expect(list).toHaveLength(101)
    expect(list[100]).toEqual({
      flashSaleId: 100, timeslotId: 101, start: new Date(1797588000_000), end: new Date(1797609600_000), status: 1, type: 1, clicks: 3, reminders: 2,
    })
    expect(sent[0].params).toEqual({ type: 0, start_time: 1797580000, end_time: 1797700000, offset: 0, limit: 100 })
  })

  it("lists nothing when the shop has no sessions", async () => {
    const { client } = setup({ get_shop_flash_sale_list: { total_count: 0 } })
    expect(await client.list(new Date(0), new Date(1000))).toEqual([])
  })

  it("removes a session that has not started, and switches off one that runs", async () => {
    const { sent, client } = setup({ delete_shop_flash_sale: {}, update_shop_flash_sale: {} })
    await client.remove(900)
    await client.switchOff(901)
    expect(sent).toEqual([
      { method: "POST", path: "delete_shop_flash_sale", body: { flash_sale_id: 900 } },
      { method: "POST", path: "update_shop_flash_sale", body: { flash_sale_id: 901, status: 2 } },
    ])
  })

  it("switches off single options, one entry per listing", async () => {
    const { sent, client } = setup({ update_shop_flash_sale_items: { failed_items: [] } })
    await client.switchOffItems(900, [item(), APRICOT, BLUE])
    expect(sent[0].body).toEqual({
      flash_sale_id: 900,
      items: [
        { item_id: 40426532493, models: [{ model_id: 307549315765, status: 0 }] },
        { item_id: 55952823103, models: [{ model_id: 292953005422, status: 0 }, { model_id: 292953005431, status: 0 }] },
      ],
    })
  })

  it("fails when Shopee would not switch an option off", async () => {
    const { client } = setup({ update_shop_flash_sale_items: { failed_items: [{ item_id: 1, model_id: 2, err_msg: "cannot edit" }] } })
    await expect(client.switchOffItems(900, [item()])).rejects.toThrow("cannot edit")
  })
})
