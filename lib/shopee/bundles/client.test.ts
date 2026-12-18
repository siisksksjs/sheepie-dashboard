import { describe, expect, it } from "vitest"

import { BUNDLE_PATHS, createBundleClient, type BundleTerms } from "./client"

const auth = { shopId: 1, accessToken: "tok" }
const terms: BundleTerms = {
  name: "Buy more", start: new Date("2026-12-17T03:10:00Z"), end: new Date("2026-12-31T16:59:00Z"), itemIds: [20, 30],
  tiers: [{ pieces: 2, percent: 5 }, { pieces: 3, percent: 10 }], maxSets: 10,
}
// The form of the shop's own bundle of 2025.
const raw = {
  bundle_deal_id: 5, name: "Buy more", start_time: 1797477000, end_time: 1798736340, purchase_limit: 10,
  bundle_deal_rule: { rule_type: 2, discount_value: 0, fix_price: 0, discount_percentage: 5, min_amount: 2, additional_tiers: [{ min_amount: 3, discount_percentage: 10, fix_price: 0, discount_value: 0 }] },
}
const items = { item_list: [{ item_id: 20, status: 1 }, { item_id: 30, status: 1 }], total_count: 2 }

function setup(answers: Record<string, unknown>) {
  const sent: { method: string; path: string; params?: unknown; body?: unknown }[] = []
  const request = async (method: "GET" | "POST", path: string, _auth: unknown, options: { params?: Record<string, string | number>; body?: unknown } = {}) => {
    sent.push({ method, path: path.replace("/api/v2/bundle_deal/", ""), ...options })
    const answer = answers[path.replace("/api/v2/bundle_deal/", "")]
    return { response: typeof answer === "function" ? answer(options) : answer } as Record<string, unknown>
  }
  return { sent, client: createBundleClient({ request }, auth) }
}
const read = (change: Record<string, unknown> = {}, list: unknown = items) => setup({ get_bundle_deal: { ...raw, ...change }, get_bundle_deal_item: list }).client.read(5)

describe("bundle client", () => {
  it("can only reach bundle deals", () => {
    expect([...BUNDLE_PATHS].sort()).toEqual([
      "add_bundle_deal", "add_bundle_deal_item", "delete_bundle_deal", "end_bundle_deal", "get_bundle_deal", "get_bundle_deal_item", "get_bundle_deal_list",
    ])
  })

  it("makes a bundle with percentages, the first step apart from the others", async () => {
    const { sent, client } = setup({ add_bundle_deal: { bundle_deal_id: 5 } })
    expect(await client.create(terms)).toBe(5)
    await client.create({ ...terms, tiers: [{ pieces: 2, percent: 5 }] })
    expect(sent[0]).toEqual({
      method: "POST", path: "add_bundle_deal",
      body: {
        name: "Buy more", start_time: 1797477000, end_time: 1798736340, rule_type: 2, min_amount: 2, discount_percentage: 5, purchase_limit: 10,
        additional_tiers: [{ min_amount: 3, discount_percentage: 10 }],
      },
    })
    expect(sent[1].body).not.toHaveProperty("additional_tiers")
    await expect(setup({ add_bundle_deal: {} }).client.create(terms)).rejects.toThrow("without saying which")
  })

  it("adds the products, and says why Shopee refused one", async () => {
    const { sent, client } = setup({ add_bundle_deal_item: { failed_list: [], success_list: [20, 30] } })
    await client.addItems(5, [20, 30])
    expect(sent[0].body).toEqual({ bundle_deal_id: 5, item_list: [{ item_id: 20, status: 1 }, { item_id: 30, status: 1 }] })
    const refused = setup({ add_bundle_deal_item: { success_list: [30], failed_list: [{ item_id: 20, fail_error: "bundle.bundle_deal_overlap_error", fail_message: "The item is already in add on deal" }] } })
    await expect(refused.client.addItems(5, [20, 30])).rejects.toThrow("bundle.bundle_deal_overlap_error - The item is already in add on deal")
  })

  it("reads a bundle back", async () => {
    expect(await read()).toEqual(terms)
    const rule = raw.bundle_deal_rule
    // The documentation shows one object instead of a list.
    expect(await read({ bundle_deal_rule: { ...rule, additional_tiers: rule.additional_tiers[0] } })).toEqual(terms)
    for (const none of [null, undefined, [], {}, [{ min_amount: 0, discount_percentage: 0 }]]) {
      expect((await read({ bundle_deal_rule: { ...rule, additional_tiers: none } })).tiers).toEqual([{ pieces: 2, percent: 5 }])
    }
  })

  it("never takes another kind of discount or a switched off product for what was approved", async () => {
    expect((await read({ bundle_deal_rule: { ...raw.bundle_deal_rule, rule_type: 1 } })).tiers[0].percent).toBeNaN()
    expect((await read({}, { item_list: [{ item_id: 20, status: 1 }, { item_id: 30, status: 2 }] })).itemIds).toEqual([20])
    await expect(read({}, {})).rejects.toThrow("without its products")
    expect((await read({}, { item_list: [{ item_id: 20, status: "1" }, { item_id: 30, status: 1 }] })).itemIds).toEqual([20, 30])
  })

  it("lists scheduled and running bundles, page by page, and knows an empty shop", async () => {
    const { sent, client } = setup({
      get_bundle_deal_list: ({ params }: { params: { time_status: number; page_no: number } }) =>
        params.time_status === 2 ? { bundle_deal_list: [], more: false } : { bundle_deal_list: [{ ...raw, bundle_deal_id: params.page_no }], more: params.page_no === 1 },
    })
    expect(await client.listOpen()).toEqual([1, 2].map((id) => ({ id, name: "Buy more", start: terms.start })))
    expect(sent.map(({ params }) => params)).toEqual([
      { time_status: 2, page_no: 1, page_size: 100 }, { time_status: 3, page_no: 1, page_size: 100 }, { time_status: 3, page_no: 2, page_size: 100 },
    ])
    expect(await setup({ get_bundle_deal_list: { bundle_deal_list: null, more: false } }).client.listOpen()).toEqual([])
    await expect(setup({ get_bundle_deal_list: {} }).client.listOpen()).rejects.toThrow("without its bundles")
  })

  it("ends and deletes", async () => {
    const { sent, client } = setup({})
    await client.end(5)
    await client.remove(5)
    expect(sent.map(({ path, body }) => [path, body])).toEqual([["end_bundle_deal", { bundle_deal_id: 5 }], ["delete_bundle_deal", { bundle_deal_id: 5 }]])
  })
})
