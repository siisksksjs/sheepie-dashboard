import { describe, expect, it } from "vitest"

import { createVoucherClient, VOUCHER_PATHS, type VoucherTerms } from "./client"

const auth = { shopId: 1, accessToken: "tok" }
const terms: VoucherTerms = {
  name: "Add one more", code: "HEMAT", start: new Date("2026-12-17T03:10:00Z"), end: new Date("2026-12-31T16:59:00Z"),
  itemIds: [20, 30], shown: "everyone", percent: null, amount: 15_000, minSpend: 300_000, quantity: 100,
}
const raw = {
  voucher_id: 5, voucher_code: "SHEEHEMAT", voucher_name: "Add one more", voucher_type: 2, reward_type: 1, usage_quantity: 100, current_usage: 3,
  start_time: 1797477000, end_time: 1798736340, min_basket_price: 300_000, discount_amount: 15_000, display_channel_list: [1], item_id_list: [20, 30],
}

function setup(answers: Record<string, unknown>) {
  const sent: { method: string; path: string; params?: unknown; body?: unknown }[] = []
  const request = async (method: "GET" | "POST", path: string, _auth: unknown, options: { params?: Record<string, string | number>; body?: unknown } = {}) => {
    sent.push({ method, path, ...options })
    const answer = answers[path.replace("/api/v2/voucher/", "")]
    return { response: typeof answer === "function" ? answer(options) : answer } as Record<string, unknown>
  }
  return { sent, client: createVoucherClient({ request }, auth) }
}

describe("voucher client", () => {
  it("can only reach vouchers", () => {
    expect([...VOUCHER_PATHS].sort()).toEqual(["add_voucher", "delete_voucher", "end_voucher", "get_voucher", "get_voucher_list"])
  })

  it("sends an amount off for some products", async () => {
    const { sent, client } = setup({ add_voucher: { voucher_id: 5 } })
    expect(await client.create(terms)).toBe(5)
    expect(sent).toEqual([{
      method: "POST", path: "/api/v2/voucher/add_voucher",
      body: {
        voucher_name: "Add one more", voucher_code: "HEMAT", start_time: 1797477000, end_time: 1798736340, voucher_type: 2, item_id_list: [20, 30],
        reward_type: 1, discount_amount: 15_000, min_basket_price: 300_000, usage_quantity: 100, display_channel_list: [1],
      },
    }])
  })

  it("sends a percentage for the whole shop, only in a live or only with the code", async () => {
    const { sent, client } = setup({ add_voucher: { voucher_id: 5 } })
    await client.create({ ...terms, itemIds: null, percent: 5, amount: 20_000, shown: "live" })
    await client.create({ ...terms, shown: "code" })
    expect(sent[0].body).toMatchObject({ voucher_type: 1, reward_type: 2, percentage: 5, max_price: 20_000, display_channel_list: [4] })
    expect(sent[0].body).not.toHaveProperty("item_id_list")
    expect(sent[0].body).not.toHaveProperty("discount_amount")
    expect(sent[1].body).toMatchObject({ display_channel_list: [] })
  })

  it("fails when Shopee does not say which voucher it made", async () => {
    await expect(setup({ add_voucher: {} }).client.create(terms)).rejects.toThrow("without saying which")
  })

  it("reads a voucher back", async () => {
    expect(await setup({ get_voucher: raw }).client.read(5)).toEqual({ ...terms, code: "SHEEHEMAT", used: 3 })
    // Shopee leaves the channels out for a hidden one and the products out for the whole shop.
    const hidden = { ...raw, voucher_type: 1, reward_type: 2, percentage: 5, max_price: 20_000, discount_amount: undefined, display_channel_list: undefined, item_id_list: undefined }
    expect(await setup({ get_voucher: hidden }).client.read(5)).toMatchObject({ shown: "code", itemIds: null, percent: 5, amount: 20_000 })
    expect((await setup({ get_voucher: { ...raw, display_channel_list: [4] } }).client.read(5)).shown).toBe("live")
    expect((await setup({ get_voucher: { ...raw, display_channel_list: [3] } }).client.read(5)).shown).toBe("other")
    expect((await setup({ get_voucher: { ...raw, reward_type: 3 } }).client.read(5)).amount).toBeNaN()
  })

  it("lists scheduled and running vouchers, page by page, and knows an empty shop", async () => {
    const { sent, client } = setup({
      get_voucher_list: ({ params }: { params: { status: string; page_no: number } }) =>
        params.status === "upcoming" ? { voucher_list: null, more: false } : { voucher_list: [{ ...raw, voucher_id: params.page_no }], more: params.page_no === 1 },
    })
    expect(await client.listOpen()).toEqual([1, 2].map((voucherId) => ({ voucherId, name: "Add one more", start: terms.start })))
    expect(sent).toHaveLength(3)
    await expect(setup({ get_voucher_list: { voucher_list: null, more: true } }).client.listOpen()).rejects.toThrow("without its vouchers")
    await expect(setup({ get_voucher_list: {} }).client.listOpen()).rejects.toThrow("without its vouchers")
  })

  it("ends and deletes", async () => {
    const { sent, client } = setup({})
    await client.end(5)
    await client.remove(5)
    expect(sent.map(({ path, body }) => [path, body])).toEqual([
      ["/api/v2/voucher/end_voucher", { voucher_id: 5 }], ["/api/v2/voucher/delete_voucher", { voucher_id: 5 }],
    ])
  })
})
