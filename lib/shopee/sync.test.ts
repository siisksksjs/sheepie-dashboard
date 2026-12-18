import { beforeEach, describe, expect, it, vi } from "vitest"

import type { OrderStatus } from "@/lib/types/database.types"
import type { ListingMap, ShopeeOrderPayload } from "./build-order"
import {
  ShopeeApiError,
  createShopeeClient,
  type ShopeeAuth,
  type ShopeeEscrow,
  type ShopeeOrderDetail,
  type ShopeeTokens,
} from "./client"
import type { ApplyResult, ShopeeConnection, ShopeeStore } from "./store"
import { pollShopeeOrders, syncShopeeOrders, type SyncDeps } from "./sync"

const { triggerNotificationSender } = vi.hoisted(() => ({
  triggerNotificationSender: vi.fn(async () => ({ success: true, skipped: false })),
}))
vi.mock("@/lib/notifications/trigger-sender", () => ({ triggerNotificationSender }))

const NOW = new Date("2026-11-04T10:00:00Z")
const HOUR_MS = 3600_000
const SYNC_START = new Date("2026-11-01T00:00:00Z")
const AFTER_START = Math.floor(SYNC_START.getTime() / 1000) + 86400

type QueueRow = { reason: string; detail: unknown; orderId?: string; resolvedAt: Date | null }

function connection(overrides: Partial<ShopeeConnection> = {}): ShopeeConnection {
  return {
    channel: "shopee",
    shopId: 555,
    accessToken: "access_live_secret",
    refreshToken: "refresh_live_secret",
    accessExpiresAt: new Date(NOW.getTime() + 3 * HOUR_MS),
    refreshExpiresAt: new Date(NOW.getTime() + 20 * 24 * HOUR_MS),
    syncStartAt: SYNC_START,
    lastSyncedUntil: new Date(NOW.getTime() - 15 * 60_000),
    consecutiveFailures: 0,
    lastSyncError: null,
    lastAlertAt: null,
    lastAlertKind: null,
    lastPushAt: null,
    updatedAt: NOW,
    ...overrides,
  }
}

function detail(sn: string, status: string, overrides: Partial<ShopeeOrderDetail> = {}): ShopeeOrderDetail {
  return {
    order_sn: sn,
    order_status: status,
    create_time: AFTER_START,
    update_time: AFTER_START + 600,
    item_list: [
      {
        item_id: 1,
        model_id: 10,
        item_name: "Sleep Mask",
        model_name: "Black",
        model_quantity_purchased: 2,
        model_discounted_price: 99000,
      },
    ],
    ...overrides,
  }
}

function makeStore(conn: ShopeeConnection | null) {
  const state = {
    connection: conn,
    queue: new Map<string, QueueRow>(),
    listing: new Map([["1:10", { sku: "SLP-001", pack_size: "single" }]]) as ListingMap,
    orders: new Map<string, { id: string; status: OrderStatus }>(),
    channelFees: new Map<string, number>(),
    applyResult: (payload: ShopeeOrderPayload): ApplyResult | Error => {
      void payload
      return { action: "created", orderId: "order-uuid", ledgerEntries: 1 }
    },
  }

  const store = {
    getConnection: vi.fn(async () => state.connection),
    saveTokens: vi.fn(async (shopId: number, tokens: ShopeeTokens) => {
      state.connection = { ...state.connection!, shopId, ...tokens }
    }),
    saveCursor: vi.fn(async (until: Date) => {
      state.connection = { ...state.connection!, lastSyncedUntil: until }
    }),
    recordFailure: vi.fn(async (message: string) => {
      const count = state.connection!.consecutiveFailures + 1
      state.connection = { ...state.connection!, consecutiveFailures: count, lastSyncError: message }
      return count
    }),
    resetFailures: vi.fn(async () => {
      state.connection = { ...state.connection!, consecutiveFailures: 0, lastSyncError: null }
    }),
    loadListingMap: vi.fn(async () => state.listing),
    queue: vi.fn(async (sn: string, reason: string, detail: unknown, orderId?: string) => {
      // Mirrors createShopeeStore: return_review never touches an existing return_review row.
      const current = state.queue.get(sn)
      if (reason === "return_review" && current?.reason === "return_review") return { opened: false }
      state.queue.set(sn, { reason, detail, orderId, resolvedAt: null })
      return { opened: !current || current.resolvedAt !== null || current.reason !== reason }
    }),
    resolveQueue: vi.fn(async (sn: string) => {
      const row = state.queue.get(sn)
      if (row && (row.reason === "unmapped_item" || row.reason === "error")) row.resolvedAt = NOW
    }),
    openRetryableSns: vi.fn(async () =>
      [...state.queue.entries()]
        .filter(([, row]) => (row.reason === "unmapped_item" || row.reason === "error") && !row.resolvedAt)
        .map(([sn]) => sn)
    ),
    findOrder: vi.fn(async (sn: string) => state.orders.get(sn) ?? null),
    applyOrder: vi.fn(async (payload: ShopeeOrderPayload, via: "push" | "poll") => {
      void via
      const result = state.applyResult(payload)
      if (result instanceof Error) throw result
      return result
    }),
    setChannelFees: vi.fn(async (orderId: string, fees: number) => {
      state.channelFees.set(orderId, fees)
    }),
    countRecentSyncedVia: vi.fn(async () => ({ push: 0, poll: 0 })),
    markAlerted: vi.fn(async () => {}),
    markPushReceived: vi.fn(async () => {}),
  } satisfies ShopeeStore

  return { state, store }
}

function makeShopee(details: ShopeeOrderDetail[] = []) {
  const shopee = {
    buildAuthUrl: vi.fn(() => ""),
    getTokens: vi.fn(),
    refreshTokens: vi.fn(
      async (): Promise<ShopeeTokens> => ({
        accessToken: "access_new",
        refreshToken: "refresh_new",
        accessExpiresAt: new Date(NOW.getTime() + 4 * HOUR_MS),
        refreshExpiresAt: new Date(NOW.getTime() + 30 * 24 * HOUR_MS),
      })
    ),
    listOrderSns: vi.fn<(auth: ShopeeAuth, range: { from: number; to: number }) => Promise<string[]>>(
      async () => []
    ),
    getOrderDetails: vi.fn(async (_auth: unknown, sns: string[]) =>
      details.filter((d) => sns.includes(d.order_sn))
    ),
    getEscrowDetail: vi.fn<(auth: ShopeeAuth, orderSn: string) => Promise<ShopeeEscrow>>(async () => ({
      sellingPrice: 198000,
      escrowAmount: 158000,
      bundleLines: [],
    })),
  }
  return shopee
}

function deps(store: ShopeeStore, shopee: ReturnType<typeof makeShopee>): SyncDeps {
  return {
    store,
    shopee: shopee as unknown as ReturnType<typeof createShopeeClient>,
    now: () => NOW,
  }
}

beforeEach(() => {
  triggerNotificationSender.mockClear()
})

describe("syncShopeeOrders", () => {
  it("skips everything before go-live", async () => {
    for (const conn of [null, connection({ syncStartAt: null })]) {
      const { store } = makeStore(conn)
      const shopee = makeShopee([detail("A", "PROCESSED")])

      const summary = await syncShopeeOrders(["A", "B"], "push", deps(store, shopee))

      expect(summary).toEqual({ created: 0, updated: 0, queued: 0, skipped: 2, ledgerEntries: 0, failedOrders: [] })
      expect(shopee.getOrderDetails).not.toHaveBeenCalled()
      expect(store.applyOrder).not.toHaveBeenCalled()
    }
  })

  it("skips orders created before sync_start_at", async () => {
    const { store } = makeStore(connection())
    const created = Math.floor(SYNC_START.getTime() / 1000) - 1
    const shopee = makeShopee([detail("A", "PROCESSED", { create_time: created })])

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary.skipped).toBe(1)
    expect(store.applyOrder).not.toHaveBeenCalled()
    expect(store.queue).not.toHaveBeenCalled()
  })

  it("ready_to_ship is not created", async () => {
    const { store } = makeStore(connection())
    const shopee = makeShopee([detail("A", "READY_TO_SHIP"), detail("B", "IN_CANCEL")])

    const summary = await syncShopeeOrders(["A", "B"], "push", deps(store, shopee))

    expect(summary.skipped).toBe(2)
    expect(store.applyOrder).not.toHaveBeenCalled()
    expect(store.queue).not.toHaveBeenCalled()
  })

  it("unmapped order is queued and not applied", async () => {
    const { store } = makeStore(connection())
    const unmappedItem = {
      item_id: 2,
      model_id: 20,
      item_name: "Pillow",
      model_name: "Grey",
      model_quantity_purchased: 1,
      model_discounted_price: 150000,
    }
    const shopee = makeShopee([
      detail("A", "PROCESSED", { item_list: [...detail("A", "PROCESSED").item_list, unmappedItem] }),
    ])

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary.queued).toBe(1)
    expect(store.queue).toHaveBeenCalledWith("A", "unmapped_item", {
      items: [{ item_id: 2, model_id: 20, item_name: "Pillow", model_name: "Grey" }],
    })
    expect(store.applyOrder).not.toHaveBeenCalled()
  })

  it("mapped order applies and resolves queue", async () => {
    const { state, store } = makeStore(connection())
    state.queue.set("A", { reason: "unmapped_item", detail: {}, resolvedAt: null })
    state.applyResult = () => ({ action: "created", orderId: "order-uuid", ledgerEntries: 2 })
    const shopee = makeShopee([detail("A", "SHIPPED")])

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary).toEqual({ created: 1, updated: 0, queued: 0, skipped: 0, ledgerEntries: 2, failedOrders: [] })
    expect(store.applyOrder).toHaveBeenCalledTimes(1)
    const [payload, via] = store.applyOrder.mock.calls[0]
    expect(via).toBe("push")
    expect(payload).toMatchObject({
      order_sn: "A",
      status: "shipped",
      lines: [{ sku: "SLP-001", pack_size: "single", quantity: 2, selling_price: 99000 }],
    })
    expect(store.resolveQueue).toHaveBeenCalledWith("A")
    expect(state.queue.get("A")?.resolvedAt).toEqual(NOW)
    expect(triggerNotificationSender).toHaveBeenCalledTimes(1)
  })

  it("does not trigger notifications when no stock moved", async () => {
    const { state, store } = makeStore(connection())
    state.applyResult = () => ({ action: "unchanged", orderId: "order-uuid", ledgerEntries: 0 })
    const shopee = makeShopee([detail("A", "SHIPPED")])

    const summary = await syncShopeeOrders(["A"], "poll", deps(store, shopee))

    expect(summary).toEqual({ created: 0, updated: 0, queued: 0, skipped: 1, ledgerEntries: 0, failedOrders: [] })
    expect(triggerNotificationSender).not.toHaveBeenCalled()
  })

  it("queues returns for review, linking the dashboard order when there is one", async () => {
    const { state, store } = makeStore(connection())
    state.orders.set("A", { id: "order-a", status: "shipped" })
    const shopee = makeShopee([detail("A", "TO_RETURN"), detail("B", "TO_RETURN")])

    const summary = await syncShopeeOrders(["A", "B"], "poll", deps(store, shopee))

    expect(summary).toMatchObject({ queued: 2, skipped: 0 })
    expect(store.queue).toHaveBeenCalledTimes(2)
    expect(store.queue).toHaveBeenCalledWith("A", "return_review", {}, "order-a")
    expect(store.queue).toHaveBeenCalledWith("B", "return_review", {
      message: "Return requested before the order was synced",
    })
    expect(store.applyOrder).not.toHaveBeenCalled()
  })

  it("return on first sight is queued for review and its open queue row is not resolved", async () => {
    const { state, store } = makeStore(connection())
    // B failed earlier and never reached the dashboard; now the buyer wants a return.
    state.queue.set("B", { reason: "error", detail: { message: "timeout" }, resolvedAt: null })
    const shopee = makeShopee([detail("B", "TO_RETURN")])

    const summary = await syncShopeeOrders(["B"], "poll", deps(store, shopee))

    expect(summary).toMatchObject({ queued: 1, skipped: 0 })
    expect(store.resolveQueue).not.toHaveBeenCalled()
    expect(state.queue.get("B")).toEqual({
      reason: "return_review",
      detail: { message: "Return requested before the order was synced" },
      orderId: undefined,
      resolvedAt: null,
    })
  })

  it("returned order is not queued for return review", async () => {
    const { state, store } = makeStore(connection())
    state.orders.set("A", { id: "order-a", status: "returned" })
    const shopee = makeShopee([detail("A", "TO_RETURN")])

    const summary = await syncShopeeOrders(["A"], "poll", deps(store, shopee))

    expect(summary).toMatchObject({ queued: 0, skipped: 1 })
    expect(store.queue).not.toHaveBeenCalled()
  })

  it("skipping an order resolves its stale error row", async () => {
    const { state, store } = makeStore(connection())
    const beforeStart = Math.floor(SYNC_START.getTime() / 1000) - 1
    for (const sn of ["OLD", "RTS", "HOLD", "GONE", "RET"]) {
      state.queue.set(sn, { reason: sn === "HOLD" ? "unmapped_item" : "error", detail: {}, resolvedAt: null })
    }
    // Staff already recorded this return, so there is nothing to review.
    state.orders.set("RET", { id: "order-ret", status: "returned" })
    state.applyResult = () => ({ action: "skipped", orderId: null, ledgerEntries: 0 })
    const shopee = makeShopee([
      detail("OLD", "PROCESSED", { create_time: beforeStart }),
      detail("RTS", "READY_TO_SHIP"),
      detail("HOLD", "IN_CANCEL"),
      detail("GONE", "CANCELLED"),
      detail("RET", "TO_RETURN"),
    ])

    const summary = await syncShopeeOrders(["OLD", "RTS", "HOLD", "GONE", "RET"], "poll", deps(store, shopee))

    expect(summary).toEqual({ created: 0, updated: 0, queued: 0, skipped: 5, ledgerEntries: 0, failedOrders: [] })
    for (const sn of ["OLD", "RTS", "HOLD", "GONE", "RET"]) {
      expect(store.resolveQueue).toHaveBeenCalledWith(sn)
      expect(state.queue.get(sn)?.resolvedAt).toEqual(NOW)
    }
  })

  it("expired access token throws without refreshing", async () => {
    const { store } = makeStore(connection({ accessExpiresAt: new Date(NOW.getTime() - 60_000) }))
    const shopee = makeShopee([detail("A", "PROCESSED")])

    const error = await syncShopeeOrders(["A"], "push", deps(store, shopee)).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ShopeeApiError)
    expect((error as ShopeeApiError).code).toBe("expired_token")
    expect(shopee.refreshTokens).not.toHaveBeenCalled()
    expect(store.saveTokens).not.toHaveBeenCalled()
    expect(shopee.getOrderDetails).not.toHaveBeenCalled()
  })

  it("one bad order does not stop the batch", async () => {
    const { state, store } = makeStore(connection())
    state.applyResult = (payload) =>
      payload.order_sn === "A"
        ? new Error("Bundle SLP-001 has no component composition.")
        : { action: "created", orderId: "order-b", ledgerEntries: 1 }
    const shopee = makeShopee([detail("A", "PROCESSED"), detail("B", "PROCESSED")])

    const summary = await syncShopeeOrders(["A", "B"], "push", deps(store, shopee))

    expect(summary).toEqual({
      created: 1,
      updated: 0,
      queued: 1,
      skipped: 0,
      ledgerEntries: 1,
      failedOrders: [{ orderSn: "A", reason: "error", message: "Bundle SLP-001 has no component composition." }],
    })
    expect(store.queue).toHaveBeenCalledWith("A", "error", {
      message: "Bundle SLP-001 has no component composition.",
    })
    expect(store.applyOrder).toHaveBeenCalledTimes(2)
    expect(store.resolveQueue).toHaveBeenCalledWith("B")
    expect(store.resolveQueue).not.toHaveBeenCalledWith("A")
  })
})

describe("pollShopeeOrders", () => {
  it("reports not_connected and not_started without calling Shopee", async () => {
    const missing = makeStore(null)
    const shopee = makeShopee()
    expect(await pollShopeeOrders(deps(missing.store, shopee), { allowRefresh: true })).toEqual({
      status: "not_connected",
      consecutiveFailures: 0,
    })

    const notStarted = makeStore(connection({ syncStartAt: null }))
    expect(await pollShopeeOrders(deps(notStarted.store, shopee), { allowRefresh: true })).toEqual({
      status: "not_started",
      consecutiveFailures: 0,
    })
    expect(shopee.listOrderSns).not.toHaveBeenCalled()
  })

  it("poll retries open unmapped and error queue items", async () => {
    const { state, store } = makeStore(connection())
    state.listing = new Map() as ListingMap
    const shopee = makeShopee([detail("A", "PROCESSED"), detail("B", "SHIPPED"), detail("C", "TO_RETURN")])

    // First sight: A has no listing mapping yet, so it is queued.
    await syncShopeeOrders(["A"], "push", deps(store, shopee))
    expect(state.queue.get("A")?.reason).toBe("unmapped_item")
    state.queue.set("B", { reason: "error", detail: { message: "timeout" }, resolvedAt: null })
    state.queue.set("C", { reason: "return_review", detail: {}, orderId: "order-c", resolvedAt: null })

    // Staff maps the listing; A's update_time is now outside the poll window.
    state.listing = new Map([["1:10", { sku: "SLP-001", pack_size: "single" }]]) as ListingMap
    shopee.listOrderSns.mockResolvedValue([])
    shopee.getOrderDetails.mockClear()

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result.status).toBe("ok")
    expect(shopee.getOrderDetails.mock.calls[0][1]).toEqual(["A", "B"])
    expect(store.applyOrder.mock.calls.map(([payload]) => payload.order_sn)).toEqual(["A", "B"])
    expect(store.applyOrder.mock.calls.every(([, via]) => via === "poll")).toBe(true)
    expect(state.queue.get("A")?.resolvedAt).toEqual(NOW)
    expect(state.queue.get("B")?.resolvedAt).toEqual(NOW)
    expect(state.queue.get("C")?.resolvedAt).toBeNull()
  })

  it("poll window starts one hour before last cursor", async () => {
    const lastSyncedUntil = new Date(NOW.getTime() - 15 * 60_000)
    const { state, store } = makeStore(connection({ lastSyncedUntil, consecutiveFailures: 2 }))
    const shopee = makeShopee([detail("A", "PROCESSED"), detail("B", "PROCESSED")])
    shopee.listOrderSns.mockResolvedValue(["A", "B", "A"])
    state.queue.set("B", { reason: "error", detail: {}, resolvedAt: null })

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(shopee.listOrderSns).toHaveBeenCalledWith(
      { shopId: 555, accessToken: "access_live_secret" },
      { from: (lastSyncedUntil.getTime() - HOUR_MS) / 1000, to: NOW.getTime() / 1000 }
    )
    expect(shopee.getOrderDetails.mock.calls[0][1]).toEqual(["A", "B"])
    expect(result).toEqual({
      status: "ok",
      consecutiveFailures: 0,
      summary: { created: 2, updated: 0, queued: 0, skipped: 0, ledgerEntries: 2, failedOrders: [] },
    })
    expect(store.saveCursor).toHaveBeenCalledWith(NOW)
    expect(state.connection?.lastSyncedUntil).toEqual(NOW)
    expect(store.resetFailures).toHaveBeenCalled()
    expect(state.connection?.consecutiveFailures).toBe(0)
  })

  it("sn missing from order detail is queued as error", async () => {
    const { state, store } = makeStore(connection())
    // Shopee lists A and B, but get_order_detail only returns A.
    const shopee = makeShopee([detail("A", "PROCESSED")])
    shopee.listOrderSns.mockResolvedValue(["A", "B"])

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result).toEqual({
      status: "ok",
      consecutiveFailures: 0,
      summary: {
        created: 1,
        updated: 0,
        queued: 1,
        skipped: 0,
        ledgerEntries: 1,
        failedOrders: [{ orderSn: "B", reason: "error", message: "Shopee returned no detail" }],
      },
    })
    expect(store.queue).toHaveBeenCalledWith("B", "error", { message: "Shopee returned no detail" })
    expect(store.applyOrder.mock.calls.map(([payload]) => payload.order_sn)).toEqual(["A"])
    expect(store.saveCursor).toHaveBeenCalledWith(NOW)
    expect(await store.openRetryableSns()).toEqual(["B"])
    expect(state.queue.get("B")?.resolvedAt).toBeNull()
  })

  it("first poll window starts one hour before sync_start_at", async () => {
    const { store } = makeStore(connection({ lastSyncedUntil: null }))
    const shopee = makeShopee()

    await pollShopeeOrders(deps(store, shopee), { allowRefresh: false })

    expect(shopee.listOrderSns.mock.calls[0][1]).toEqual({
      from: (SYNC_START.getTime() - HOUR_MS) / 1000,
      to: NOW.getTime() / 1000,
    })
  })

  it("failed poll keeps cursor and counts failure", async () => {
    const lastSyncedUntil = new Date(NOW.getTime() - 15 * 60_000)
    const { state, store } = makeStore(connection({ lastSyncedUntil, consecutiveFailures: 1 }))
    const shopee = makeShopee()
    shopee.listOrderSns.mockRejectedValue(
      new ShopeeApiError("error_server", "Shopee API /api/v2/order/get_order_list: error_server - busy")
    )

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result).toEqual({
      status: "failed",
      consecutiveFailures: 2,
      error: "Shopee API /api/v2/order/get_order_list: error_server - busy",
    })
    expect(store.saveCursor).not.toHaveBeenCalled()
    expect(store.resetFailures).not.toHaveBeenCalled()
    expect(state.connection?.lastSyncedUntil).toEqual(lastSyncedUntil)
    expect(store.recordFailure).toHaveBeenCalledTimes(1)
    const [message] = store.recordFailure.mock.calls[0]
    expect(message).not.toContain("access_live_secret")
    expect(message).not.toContain("refresh_live_secret")
  })

  it("refreshes only when allowRefresh and under one hour left", async () => {
    const soon = new Date(NOW.getTime() + 30 * 60_000)
    const later = new Date(NOW.getTime() + 2 * HOUR_MS)

    for (const [accessExpiresAt, allowRefresh] of [
      [soon, false],
      [later, true],
    ] as const) {
      const { store } = makeStore(connection({ accessExpiresAt }))
      const shopee = makeShopee()
      await pollShopeeOrders(deps(store, shopee), { allowRefresh })
      expect(shopee.refreshTokens).not.toHaveBeenCalled()
      expect(store.saveTokens).not.toHaveBeenCalled()
    }

    const { state, store } = makeStore(connection({ accessExpiresAt: soon }))
    const shopee = makeShopee()
    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result.status).toBe("ok")
    expect(shopee.refreshTokens).toHaveBeenCalledWith("refresh_live_secret", 555)
    expect(store.saveTokens).toHaveBeenCalledWith(555, {
      accessToken: "access_new",
      refreshToken: "refresh_new",
      accessExpiresAt: new Date(NOW.getTime() + 4 * HOUR_MS),
      refreshExpiresAt: new Date(NOW.getTime() + 30 * 24 * HOUR_MS),
    })
    expect(state.connection?.refreshToken).toBe("refresh_new")
    expect(shopee.listOrderSns.mock.calls[0][0]).toEqual({ shopId: 555, accessToken: "access_new" })
  })

  it("retries saving refreshed tokens: first save fails, second succeeds, poll is ok", async () => {
    const { state, store } = makeStore(connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000) }))
    store.saveTokens.mockRejectedValueOnce(new Error("Shopee store saveTokens failed: timeout"))
    const shopee = makeShopee()
    const sleep = vi.fn(async () => {})

    const result = await pollShopeeOrders({ ...deps(store, shopee), sleep }, { allowRefresh: true })

    expect(result.status).toBe("ok")
    expect(shopee.refreshTokens).toHaveBeenCalledTimes(1)
    expect(store.saveTokens).toHaveBeenCalledTimes(2)
    expect(sleep.mock.calls).toEqual([[200]])
    expect(store.recordFailure).not.toHaveBeenCalled()
    expect(state.connection?.refreshToken).toBe("refresh_new")
    expect(shopee.listOrderSns.mock.calls[0][0]).toEqual({ shopId: 555, accessToken: "access_new" })
  })

  it("gives up saving refreshed tokens after 3 attempts and reports failed", async () => {
    const { store } = makeStore(connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000) }))
    store.saveTokens.mockRejectedValue(new Error("Shopee store saveTokens failed: timeout"))
    const shopee = makeShopee()
    const sleep = vi.fn(async () => {})

    const result = await pollShopeeOrders({ ...deps(store, shopee), sleep }, { allowRefresh: true })

    expect(result).toMatchObject({ status: "failed", consecutiveFailures: 1 })
    expect(result.error).toContain("Shopee store saveTokens failed: timeout")
    expect(result.error).not.toContain("access_new")
    expect(result.error).not.toContain("refresh_new")
    expect(store.saveTokens).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls).toEqual([[200], [500]])
    expect(shopee.refreshTokens).toHaveBeenCalledTimes(1)
    expect(shopee.listOrderSns).not.toHaveBeenCalled()
  })

  it("refresh failure reports needsReconnect", async () => {
    const { state, store } = makeStore(
      connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000), consecutiveFailures: 0 })
    )
    const shopee = makeShopee()
    shopee.refreshTokens.mockRejectedValue(
      new ShopeeApiError("error_auth", "Shopee API /api/v2/auth/access_token/get: error_auth - Invalid refresh_token")
    )

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result).toEqual({
      status: "needs_reconnect",
      consecutiveFailures: 1,
      error: "Shopee API /api/v2/auth/access_token/get: error_auth - Invalid refresh_token",
    })
    expect(store.recordFailure).toHaveBeenCalledTimes(1)
    expect(store.saveTokens).not.toHaveBeenCalled()
    expect(shopee.listOrderSns).not.toHaveBeenCalled()
    expect(store.saveCursor).not.toHaveBeenCalled()
    expect(state.connection?.refreshToken).toBe("refresh_live_secret")
  })

  it("shopee 5xx during refresh is failed not needs_reconnect", async () => {
    for (const code of ["http_502", "http_503"]) {
      const { state, store } = makeStore(
        connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000), consecutiveFailures: 0 })
      )
      const shopee = makeShopee()
      const message = `Shopee API /api/v2/auth/access_token/get: HTTP ${code.slice(5)} with a non-JSON body`
      shopee.refreshTokens.mockRejectedValue(new ShopeeApiError(code, message))

      const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

      expect(result).toEqual({ status: "failed", consecutiveFailures: 1, error: message })
      expect(store.recordFailure).toHaveBeenCalledWith(message)
      expect(shopee.listOrderSns).not.toHaveBeenCalled()
      expect(state.connection?.refreshToken).toBe("refresh_live_secret")
    }
  })

  it("malformed refresh response keeps stored tokens and poll status is 'failed'", async () => {
    const { state, store } = makeStore(
      connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000), consecutiveFailures: 0 })
    )
    // A real client: Shopee answers 200 with no error but an empty access token.
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ error: "", access_token: "", refresh_token: "refresh_new", expire_in: 14400 }))
    )
    const shopee = createShopeeClient({
      partnerId: 2042739,
      partnerKey: "partner_key_secret",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => NOW.getTime(),
    })

    const result = await pollShopeeOrders({ store, shopee, now: () => NOW }, { allowRefresh: true })

    expect(result.status).toBe("failed")
    expect(result.consecutiveFailures).toBe(1)
    expect(result.error).not.toContain("refresh_new")
    expect(store.saveTokens).not.toHaveBeenCalled()
    expect(state.connection?.accessToken).toBe("access_live_secret")
    expect(state.connection?.refreshToken).toBe("refresh_live_secret")
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("network error during refresh is failed not needs_reconnect", async () => {
    const { state, store } = makeStore(
      connection({ accessExpiresAt: new Date(NOW.getTime() + 10 * 60_000), consecutiveFailures: 2 })
    )
    const shopee = makeShopee()
    shopee.refreshTokens.mockRejectedValue(new TypeError("fetch failed"))

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: true })

    expect(result).toEqual({ status: "failed", consecutiveFailures: 3, error: "fetch failed" })
    expect(store.recordFailure).toHaveBeenCalledWith("fetch failed")
    expect(store.saveTokens).not.toHaveBeenCalled()
    expect(shopee.listOrderSns).not.toHaveBeenCalled()
    expect(store.saveCursor).not.toHaveBeenCalled()
    expect(state.connection?.refreshToken).toBe("refresh_live_secret")
  })
})

describe("newly failed orders", () => {
  function failing(state: ReturnType<typeof makeStore>["state"], failSns: string[]) {
    state.applyResult = (payload) =>
      failSns.includes(payload.order_sn)
        ? new Error(`apply ${payload.order_sn} failed`)
        : { action: "created", orderId: `order-${payload.order_sn}`, ledgerEntries: 1 }
  }

  it("a new error order is reported once; still open next run, it is not reported again", async () => {
    const { state, store } = makeStore(connection())
    failing(state, ["A"])
    const shopee = makeShopee([detail("A", "PROCESSED")])
    shopee.listOrderSns.mockResolvedValue(["A"])

    const first = await pollShopeeOrders(deps(store, shopee), { allowRefresh: false })
    expect(first.summary?.failedOrders).toEqual([{ orderSn: "A", reason: "error", message: "apply A failed" }])

    const second = await pollShopeeOrders(deps(store, shopee), { allowRefresh: false })
    expect(second.status).toBe("ok")
    expect(second.summary?.queued).toBe(1)
    expect(second.summary?.failedOrders).toEqual([])
  })

  it("an order that was resolved and then fails again is reported again", async () => {
    const { state, store } = makeStore(connection())
    state.queue.set("A", { reason: "error", detail: {}, resolvedAt: new Date(NOW.getTime() - HOUR_MS) })
    failing(state, ["A"])
    const shopee = makeShopee([detail("A", "PROCESSED")])

    const summary = await syncShopeeOrders(["A"], "poll", deps(store, shopee))

    expect(summary.failedOrders).toEqual([{ orderSn: "A", reason: "error", message: "apply A failed" }])
  })

  it("reports every order that newly failed in one run", async () => {
    const { state, store } = makeStore(connection())
    // C is already open from an earlier run: a retry, not a new failure.
    state.queue.set("C", { reason: "error", detail: {}, resolvedAt: null })
    failing(state, ["A", "B", "C"])
    // D is listed but Shopee returns no detail for it.
    const shopee = makeShopee([detail("A", "PROCESSED"), detail("B", "SHIPPED"), detail("C", "PROCESSED")])

    const summary = await syncShopeeOrders(["A", "B", "C", "D"], "poll", deps(store, shopee))

    expect(summary.queued).toBe(4)
    expect(summary.failedOrders).toEqual([
      { orderSn: "D", reason: "error", message: "Shopee returned no detail" },
      { orderSn: "A", reason: "error", message: "apply A failed" },
      { orderSn: "B", reason: "error", message: "apply B failed" },
    ])
  })

  it("a newly unmapped order is reported with its item and model names", async () => {
    const { state, store } = makeStore(connection())
    state.listing = new Map() as ListingMap
    const shopee = makeShopee([detail("A", "PROCESSED")])

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary.failedOrders).toEqual([
      { orderSn: "A", reason: "unmapped_item", items: [{ item_name: "Sleep Mask", model_name: "Black" }] },
    ])

    const again = await syncShopeeOrders(["A"], "poll", deps(store, shopee))
    expect(again.failedOrders).toEqual([])
  })

  it("return reviews are not failures", async () => {
    const { store } = makeStore(connection())
    const shopee = makeShopee([detail("A", "TO_RETURN")])

    const summary = await syncShopeeOrders(["A"], "poll", deps(store, shopee))

    expect(summary.queued).toBe(1)
    expect(summary.failedOrders).toEqual([])
  })

  it("a poll that fails after queueing orders still reports them", async () => {
    const { state, store } = makeStore(connection())
    failing(state, ["A"])
    store.saveCursor.mockRejectedValueOnce(new Error("db down"))
    const shopee = makeShopee([detail("A", "PROCESSED")])
    shopee.listOrderSns.mockResolvedValue(["A"])

    const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: false })

    expect(result.status).toBe("failed")
    expect(result.error).toBe("db down")
    expect(result.summary?.failedOrders).toEqual([{ orderSn: "A", reason: "error", message: "apply A failed" }])
  })
})

describe("an order with a bundle deal", () => {
  const line = { item_id: 1, model_id: 10, item_name: "Sleep Mask", model_name: "Black", model_quantity_purchased: 2, model_discounted_price: 0, promotion_type: "bundle_deal" }
  const income: ShopeeEscrow = { sellingPrice: 188100, escrowAmount: 150000, bundleLines: [{ item_id: 1, model_id: 10, quantity: 2, total: 188100 }] }

  it("is saved with what the buyer paid, not for nothing, and asks Shopee once", async () => {
    const { store, state } = makeStore(connection())
    const shopee = makeShopee([detail("A", "PROCESSED", { item_list: [line] })])
    shopee.getEscrowDetail.mockResolvedValue(income)
    expect((await syncShopeeOrders(["A"], "push", deps(store, shopee))).created).toBe(1)
    expect(store.applyOrder.mock.calls[0][0].lines).toEqual([{ sku: "SLP-001", pack_size: "single", quantity: 2, selling_price: 94050 }])
    expect(state.channelFees.get("order-uuid")).toBe(38100)
    expect(shopee.getEscrowDetail).toHaveBeenCalledTimes(1)
  })

  it("waits in the queue while Shopee has no price", async () => {
    const { store } = makeStore(connection())
    const shopee = makeShopee([detail("A", "PROCESSED", { item_list: [line] })])
    shopee.getEscrowDetail.mockRejectedValue(new ShopeeApiError("http_502", "Shopee is down"))
    expect((await syncShopeeOrders(["A"], "push", deps(store, shopee))).failedOrders).toEqual([{ orderSn: "A", reason: "error", message: "Shopee is down" }])
    expect(store.applyOrder).not.toHaveBeenCalled()
  })

  it("moves on when it is saved already, even while Shopee has no price", async () => {
    const { store, state } = makeStore(connection())
    state.orders.set("A", { id: "order-uuid", status: "paid" })
    const shopee = makeShopee([detail("A", "SHIPPED", { item_list: [line] })])
    shopee.getEscrowDetail.mockRejectedValue(new ShopeeApiError("http_502", "Shopee is down"))
    expect((await syncShopeeOrders(["A"], "push", deps(store, shopee))).failedOrders).toEqual([])
    expect(store.applyOrder).toHaveBeenCalledTimes(1)
  })

  it("needs no price to be cancelled", async () => {
    const { store } = makeStore(connection())
    const shopee = makeShopee([detail("A", "CANCELLED", { item_list: [line] })])
    await syncShopeeOrders(["A"], "push", deps(store, shopee))
    expect(store.applyOrder).toHaveBeenCalledTimes(1)
    expect(shopee.getEscrowDetail).not.toHaveBeenCalled()
  })
})

describe("channel fees", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  it("a created paid order gets Shopee's fees: selling price minus escrow", async () => {
    const { state, store } = makeStore(connection())
    const shopee = makeShopee([detail("A", "PROCESSED")])
    shopee.getEscrowDetail.mockResolvedValue({ sellingPrice: 88000, escrowAmount: 70470, bundleLines: [] })

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary.created).toBe(1)
    expect(shopee.getEscrowDetail).toHaveBeenCalledTimes(1)
    expect(shopee.getEscrowDetail).toHaveBeenCalledWith({ shopId: 555, accessToken: "access_live_secret" }, "A")
    expect(store.setChannelFees).toHaveBeenCalledWith("order-uuid", 17530)
    expect(state.channelFees.get("order-uuid")).toBe(17530)
  })

  it("a status change refreshes the fees", async () => {
    const { store, state } = makeStore(connection())
    state.channelFees.set("order-a", 162760)
    state.applyResult = () => ({ action: "updated", orderId: "order-a", ledgerEntries: 0 })
    const shopee = makeShopee([detail("A", "COMPLETED")])
    shopee.getEscrowDetail.mockResolvedValue({ sellingPrice: 838000, escrowAmount: 671050, bundleLines: [] })

    const summary = await syncShopeeOrders(["A"], "poll", deps(store, shopee))

    expect(summary.updated).toBe(1)
    expect(store.setChannelFees).toHaveBeenCalledWith("order-a", 166950)
    expect(state.channelFees.get("order-a")).toBe(166950)
  })

  it("rounds to whole rupiah and never goes below zero", async () => {
    for (const [escrow, fees] of [
      [{ sellingPrice: 88000, escrowAmount: 70469.6 }, 17530],
      [{ sellingPrice: 88000, escrowAmount: 90000 }, 0],
    ] as const) {
      const { store } = makeStore(connection())
      const shopee = makeShopee([detail("A", "PROCESSED")])
      shopee.getEscrowDetail.mockResolvedValue({ ...escrow, bundleLines: [] })

      await syncShopeeOrders(["A"], "poll", deps(store, shopee))

      expect(store.setChannelFees).toHaveBeenCalledWith("order-uuid", fees)
    }
  })

  it("does not look up fees for unchanged, skipped, queued or cancelled orders", async () => {
    const { state, store } = makeStore(connection())
    state.orders.set("RET", { id: "order-ret", status: "shipped" })
    state.applyResult = (payload) => {
      if (payload.order_sn === "SAME") return { action: "unchanged", orderId: "order-same", ledgerEntries: 0 }
      if (payload.order_sn === "NEW_CANCEL") return { action: "skipped", orderId: null, ledgerEntries: 0 }
      return { action: "updated", orderId: `order-${payload.order_sn}`, ledgerEntries: 1 }
    }
    const unmappedItem = { ...detail("X", "PROCESSED").item_list[0], item_id: 2 }
    const shopee = makeShopee([
      detail("SAME", "SHIPPED"),
      detail("NEW_CANCEL", "CANCELLED"),
      detail("CANCEL", "CANCELLED"),
      detail("RTS", "READY_TO_SHIP"),
      detail("UNMAPPED", "PROCESSED", { item_list: [unmappedItem] }),
      detail("RET", "TO_RETURN"),
    ])

    const summary = await syncShopeeOrders(
      ["SAME", "NEW_CANCEL", "CANCEL", "RTS", "UNMAPPED", "RET"],
      "poll",
      deps(store, shopee)
    )

    expect(summary).toMatchObject({ updated: 1, skipped: 3, queued: 2 })
    expect(shopee.getEscrowDetail).not.toHaveBeenCalled()
    expect(store.setChannelFees).not.toHaveBeenCalled()
  })

  it("a failed fee lookup still creates the order and is not a sync failure", async () => {
    for (const failure of [
      new ShopeeApiError("http_502", "Shopee API /api/v2/payment/get_escrow_detail: HTTP 502 with a non-JSON body"),
      new ShopeeApiError("error_not_found", "Shopee API /api/v2/payment/get_escrow_detail: error_not_found - no order"),
      new TypeError("fetch failed"),
    ]) {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const { state, store } = makeStore(connection())
      state.queue.set("A", { reason: "error", detail: {}, resolvedAt: null })
      const shopee = makeShopee([detail("A", "PROCESSED")])
      shopee.listOrderSns.mockResolvedValue(["A"])
      shopee.getEscrowDetail.mockRejectedValue(failure)

      const result = await pollShopeeOrders(deps(store, shopee), { allowRefresh: false })

      expect(result).toEqual({
        status: "ok",
        consecutiveFailures: 0,
        summary: { created: 1, updated: 0, queued: 0, skipped: 0, ledgerEntries: 1, failedOrders: [] },
      })
      expect(store.queue).not.toHaveBeenCalled()
      expect(state.queue.get("A")?.resolvedAt).toEqual(NOW)
      expect(store.setChannelFees).not.toHaveBeenCalled()
      expect(store.recordFailure).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledTimes(1)
      const [line] = warn.mock.calls[0]
      expect(line).toContain("A")
      expect(line).toContain(failure.message)
      expect(line).not.toContain("access_live_secret")
      expect(line).not.toContain("refresh_live_secret")
      warn.mockRestore()
    }
  })

  it("a failed fee save is also not a sync failure", async () => {
    const { store } = makeStore(connection())
    store.setChannelFees.mockRejectedValue(new Error("Shopee store setChannelFees failed: db down"))
    const shopee = makeShopee([detail("A", "PROCESSED")])

    const summary = await syncShopeeOrders(["A"], "push", deps(store, shopee))

    expect(summary).toEqual({ created: 1, updated: 0, queued: 0, skipped: 0, ledgerEntries: 1, failedOrders: [] })
    expect(store.queue).not.toHaveBeenCalled()
    expect(store.resolveQueue).toHaveBeenCalledWith("A")
  })

  it("a malformed escrow response from the real client is a failed lookup", async () => {
    const { store } = makeStore(connection())
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.pathname === "/api/v2/order/get_order_detail") {
        return new Response(JSON.stringify({ error: "", response: { order_list: [detail("A", "PROCESSED")] } }))
      }
      return new Response(JSON.stringify({ error: "", response: { order_income: { order_selling_price: 88000 } } }))
    })
    const shopee = createShopeeClient({
      partnerId: 2042739,
      partnerKey: "partner_key_secret",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => NOW.getTime(),
    })

    const summary = await syncShopeeOrders(["A"], "push", { store, shopee, now: () => NOW })

    expect(summary).toEqual({ created: 1, updated: 0, queued: 0, skipped: 0, ledgerEntries: 1, failedOrders: [] })
    expect(fetchImpl.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      "/api/v2/order/get_order_detail",
      "/api/v2/payment/get_escrow_detail",
    ])
    expect(store.setChannelFees).not.toHaveBeenCalled()
    expect(store.queue).not.toHaveBeenCalled()
  })
})
