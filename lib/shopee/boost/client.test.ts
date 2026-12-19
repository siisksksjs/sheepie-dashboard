import { describe, expect, it } from "vitest"

import { ShopeeApiError } from "../client"
import { createBoostClient, NOT_CONFIRMED } from "./client"

const AUTH = { shopId: 1, accessToken: "token" }

function fake(answer: Record<string, unknown> | Error) {
  const calls: { method: string; path: string; options?: unknown }[] = []
  const shopee = {
    request: async (method: "GET" | "POST", path: string, _auth: unknown, options?: unknown) => {
      calls.push({ method, path, options })
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { calls, client: createBoostClient(shopee, AUTH) }
}

describe("the boost client", () => {
  it("reads the boosted listings with their cool-down", async () => {
    const { calls, client } = fake({ response: { item_list: [{ item_id: 25697801158, cool_down_second: 14377 }] } })
    expect(await client.boosted()).toEqual([{ itemId: 25697801158, coolDownSeconds: 14377 }])
    expect(calls).toEqual([{ method: "GET", path: "/api/v2/product/get_boosted_list", options: {} }])
  })

  it("reads an empty boosted list", async () => {
    const { client } = fake({ response: { item_list: null } })
    expect(await client.boosted()).toEqual([])
  })

  it("boosts in one call and says which Shopee refused", async () => {
    const { calls, client } = fake({
      response: {
        success_list: { item_id_list: [40426532493] },
        failure_list: [{ item_id: 55952823103, failed_reason: "can not boost item repeatedly" }],
      },
    })
    expect(await client.boost([40426532493, 55952823103])).toEqual({
      boosted: [40426532493],
      refused: [{ itemId: 55952823103, reason: "can not boost item repeatedly" }],
    })
    expect(calls).toEqual([{ method: "POST", path: "/api/v2/product/boost_item", options: { body: { item_id_list: [40426532493, 55952823103] } } }])
  })

  it("notes a listing in neither list as not confirmed", async () => {
    const { client } = fake({ response: { success_list: { item_id_list: [] }, failure_list: [] } })
    expect(await client.boost([25697801158])).toEqual({ boosted: [], refused: [{ itemId: 25697801158, reason: NOT_CONFIRMED }] })
  })

  it("turns 'all failed' into every listing refused, in Shopee's words", async () => {
    const { client } = fake(
      new ShopeeApiError("product.error_boost_item_all_failed", "Shopee API /api/v2/product/boost_item: product.error_boost_item_all_failed - Boost item all failed.")
    )
    expect(await client.boost([40426532493, 25697801158])).toEqual({
      boosted: [],
      refused: [
        { itemId: 40426532493, reason: "Shopee said: Boost item all failed." },
        { itemId: 25697801158, reason: "Shopee said: Boost item all failed." },
      ],
    })
  })

  it("keeps Shopee's reason for each listing when it refused them all", async () => {
    const error = new ShopeeApiError("product.error_boost_item_all_failed", "Shopee API: product.error_boost_item_all_failed - Boost item all failed.", {
      failure_list: [
        { item_id: 40426532493, failed_reason: "The number of boosted products has reached the limit" },
        { item_id: 25697801158, failed_reason: "can not boost item repeatedly" },
      ],
    })
    expect(await fake(error).client.boost([40426532493, 25697801158])).toEqual({
      boosted: [],
      refused: [
        { itemId: 40426532493, reason: "The number of boosted products has reached the limit" },
        { itemId: 25697801158, reason: "can not boost item repeatedly" },
      ],
    })
  })

  it("lets any other problem through", async () => {
    const { client } = fake(new ShopeeApiError("error_server", "Shopee API: error_server - down"))
    await expect(client.boost([40426532493])).rejects.toThrow("down")
  })

  it("boosts nothing for an empty list", async () => {
    const { calls, client } = fake({ response: {} })
    expect(await client.boost([])).toEqual({ boosted: [], refused: [] })
    expect(calls).toEqual([])
  })
})
