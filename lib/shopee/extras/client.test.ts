import { describe, expect, it } from "vitest"

import { createExtrasClient, EXTRAS_PATHS } from "./client"

const auth = { shopId: 1, accessToken: "tok" }
type Sent = { method: string; name: string; params?: unknown; body?: unknown }

function setup(answers: Record<string, unknown>) {
  const sent: Sent[] = []
  const request = async (method: "GET" | "POST", path: string, _auth: unknown, options: { params?: Record<string, string | number>; body?: unknown } = {}) => {
    const name = path.replace("/api/v2/add_on_deal/", "")
    sent.push({ method, name, ...options })
    const answer = answers[name]
    return { response: typeof answer === "function" ? answer(options) : answer } as Record<string, unknown>
  }
  return { sent, client: createExtrasClient({ request }, auth) }
}
const start = new Date("2026-12-16T08:05:00Z")
const end = new Date("2026-12-30T16:59:00Z")

describe("extras client", () => {
  it("can only reach add-on deals", () => {
    expect([...EXTRAS_PATHS].sort()).toEqual([
      "add_add_on_deal", "add_add_on_deal_main_item", "add_add_on_deal_sub_item", "delete_add_on_deal", "end_add_on_deal",
      "get_add_on_deal", "get_add_on_deal_list", "get_add_on_deal_main_item", "get_add_on_deal_sub_item",
    ])
  })

  it("sends a discount deal, its main listings and its extras", async () => {
    const { sent, client } = setup({ add_add_on_deal: { add_on_deal_id: 77 }, add_add_on_deal_main_item: {}, add_add_on_deal_sub_item: { sub_item_list: [{ item_id: 20, model_id: 2, status: 1 }] } })
    expect(await client.createDeal({ name: "Pillow + mask", start, end, perOrder: 2, minSpend: null })).toBe(77)
    await client.addMainItems(77, [10])
    await client.addExtras(77, [{ itemId: 20, modelId: 2, price: 179_000, limit: 2 }, { itemId: 30, modelId: 0, price: 50_000, limit: 2 }])
    expect(sent).toEqual([
      { method: "POST", name: "add_add_on_deal", body: { add_on_deal_name: "Pillow + mask", start_time: 1797408300, end_time: 1798649940, promotion_type: 0, promotion_purchase_limit: 2 } },
      { method: "POST", name: "add_add_on_deal_main_item", body: { add_on_deal_id: 77, main_item_list: [{ item_id: 10, status: 1 }] } },
      {
        method: "POST", name: "add_add_on_deal_sub_item",
        body: {
          add_on_deal_id: 77,
          sub_item_list: [
            { item_id: 20, model_id: 2, status: 1, sub_item_input_price: 179_000, sub_item_limit: 2 },
            // A listing without options has no option ID.
            { item_id: 30, status: 1, sub_item_input_price: 50_000, sub_item_limit: 2 },
          ],
        },
      },
    ])
  })

  it("sends a gift deal, with gifts that have no price", async () => {
    const { sent, client } = setup({ add_add_on_deal: { add_on_deal_id: 78 }, add_add_on_deal_sub_item: {} })
    expect(await client.createDeal({ name: "Buy pillow, get Calmi", start, end, perOrder: 1, minSpend: 700_000 })).toBe(78)
    await client.addExtras(78, [{ itemId: 30, modelId: 5, price: 0, limit: 1 }])
    expect(sent).toEqual([
      {
        method: "POST", name: "add_add_on_deal",
        body: {
          add_on_deal_name: "Buy pillow, get Calmi", start_time: 1797408300, end_time: 1798649940,
          promotion_type: 1, purchase_min_spend: 700_000, per_gift_num: 1, promotion_purchase_limit: 1,
        },
      },
      { method: "POST", name: "add_add_on_deal_sub_item", body: { add_on_deal_id: 78, sub_item_list: [{ item_id: 30, model_id: 5, status: 1, sub_item_limit: 1 }] } },
    ])
  })

  it("reads a gift deal back as Shopee really sends it", async () => {
    const { client } = setup({
      get_add_on_deal: {
        add_on_deal_id: 78, add_on_deal_name: "buy cervi get calmi", start_time: 1797408300, end_time: 1798649940, sub_item_priority: null,
        purchase_min_spend: 700_000, per_gift_num: 1, source: 1, promotion_purchase_limit: 1, promotion_type: 1,
      },
      get_add_on_deal_main_item: { main_item_list: [{ item_id: 10, status: 1, fail_error: null, fail_message: null }] },
      get_add_on_deal_sub_item: { sub_item_list: [{ item_id: 30, model_id: 5, status: 1, sub_item_limit: 1, price: { promo_price: 0, promo_input_price: 0 } }] },
    })
    expect(await client.readDeal(78)).toEqual({
      name: "buy cervi get calmi", start, end, kind: "gift", perOrder: 1, minSpend: 700_000, mainItemIds: [10], extras: [{ itemId: 30, modelId: 5, price: 0, limit: 1 }],
    })
  })

  it("takes the larger of a gift deal's two limits, so neither can be wrong unseen", async () => {
    const { client } = setup({
      get_add_on_deal: { promotion_type: 1, purchase_min_spend: 700_000, per_gift_num: 1, promotion_purchase_limit: 50 },
      get_add_on_deal_main_item: { main_item_list: null }, get_add_on_deal_sub_item: { sub_item_list: null },
    })
    expect((await client.readDeal(78)).perOrder).toBe(50)
  })

  it("fails when Shopee refuses one item inside a good answer", async () => {
    const { client } = setup({
      add_add_on_deal_main_item: { main_item_list: [{ item_id: 10, status: 1, fail_error: null, fail_message: null }] },
      add_add_on_deal_sub_item: { sub_item_list: [{ item_id: 20, fail_error: "add_on.add_on_item_overlap", fail_message: "This product is already in other bundle deal" }] },
    })
    await client.addMainItems(77, [10])
    await expect(client.addExtras(77, [{ itemId: 20, modelId: 2, price: 1, limit: 1 }])).rejects.toThrow("already in other bundle deal")
  })

  it("knows that Shopee sends null instead of an empty list", async () => {
    const { client } = setup({
      get_add_on_deal_list: { add_on_deal_list: null, more: false },
      get_add_on_deal_main_item: { add_on_deal_id: 77, main_item_list: null },
      get_add_on_deal_sub_item: { add_on_deal_id: 77, sub_item_list: null },
    })
    expect(await client.listOpenDeals()).toEqual([])
    expect(await client.dealItemIds(77)).toEqual([])
  })

  it("does not take a cut-off list for an empty one", async () => {
    const { client } = setup({ get_add_on_deal_list: { add_on_deal_list: null, more: true } })
    await expect(client.listOpenDeals()).rejects.toThrow("without its deals")
  })

  it("fails without a deal ID", async () => {
    await expect(setup({ add_add_on_deal: {} }).client.createDeal({ name: "x", start, end, perOrder: 1, minSpend: null })).rejects.toMatchObject({ code: "http_malformed" })
  })

  it("reads a deal back with only what is switched on", async () => {
    const { client } = setup({
      get_add_on_deal: { add_on_deal_id: 77, add_on_deal_name: "n", start_time: 1797408300, end_time: 1798649940, promotion_type: 0, promotion_purchase_limit: 1 },
      get_add_on_deal_main_item: { main_item_list: [{ item_id: 10, status: 1 }, { item_id: 11, status: 2 }] },
      get_add_on_deal_sub_item: {
        sub_item_list: [
          { item_id: 20, model_id: 2, status: 1, sub_item_limit: 1, price: { promo_price: 179_000, promo_input_price: 179_000 } },
          { item_id: 20, model_id: 3, status: 2, sub_item_limit: 1, price: { promo_price: 0, promo_input_price: 0 } },
        ],
      },
    })
    expect(await client.readDeal(77)).toEqual({
      name: "n", start, end, kind: "extra", perOrder: 1, minSpend: null, mainItemIds: [10], extras: [{ itemId: 20, modelId: 2, price: 179_000, limit: 1 }],
    })
  })

  it("lists scheduled and running deals, also the ones made in Seller Centre", async () => {
    const deal = (id: number) => ({ add_on_deal_id: id, add_on_deal_name: `deal ${id}`, start_time: 1797408300, end_time: 1798649940 })
    const { sent, client } = setup({
      get_add_on_deal_list: ({ params }: { params: { promotion_status: string; page_no: number } }) =>
        params.promotion_status === "upcoming"
          ? { add_on_deal_list: [deal(params.page_no)], more: params.page_no === 1 }
          : { add_on_deal_list: [deal(2)], more: false },
      get_add_on_deal_main_item: { main_item_list: [{ item_id: 10, status: 1 }] },
      get_add_on_deal_sub_item: { sub_item_list: [] },
    })
    expect(await client.listOpenDeals()).toEqual([
      { dealId: 1, name: "deal 1", start, end },
      { dealId: 2, name: "deal 2", start, end },
    ])
    expect(sent.every(({ method }) => method === "GET")).toBe(true)
    expect(await client.dealItemIds(1)).toEqual([10])
  })

  it("accepts a missing list only when there is no more", async () => {
    expect(await setup({ get_add_on_deal_list: { more: false } }).client.listOpenDeals()).toEqual([])
    await expect(setup({ get_add_on_deal_list: {} }).client.listOpenDeals()).rejects.toThrow("without its deals")
  })

  it("ends and deletes", async () => {
    const { sent, client } = setup({ end_add_on_deal: {}, delete_add_on_deal: {} })
    await client.endDeal(77)
    await client.deleteDeal(77)
    expect(sent).toEqual([
      { method: "POST", name: "end_add_on_deal", body: { add_on_deal_id: 77 } },
      { method: "POST", name: "delete_add_on_deal", body: { add_on_deal_id: 77 } },
    ])
  })
})
