import { HORIZON_MS, LEAD_MS, noLongerIn, planItems, slotsToBook, stalePrices, type FlashItem, type Slot } from "@/lib/grow/flash-sales"
import type { OfferModel } from "@/lib/grow/offers"
import type { Discount, ModelPrice } from "../insights/client"
import { explain, isRefusal, logProblem } from "../problems"
import type { FlashClient } from "./client"
import type { FlashStore, RunStatus, SavedSession } from "./store"
import { stillOn, takeOff } from "./take-off"

/** Clicks, reminders and pieces sold are kept this long. */
const RESULTS_MS = 14 * 86_400_000
const DELETED = 0

export const NOTHING_IN = "No option could go in."
export const SAVED_ELSE = "Shopee saved another price or stock, so it was switched off."
export const PRICE_CHANGED = "Its price without the flash sale changed after booking."
const NOT_SAVED = "Shopee did not save it."
const LOST = "The answer from Shopee was lost, so the slot is booked again."
const LOST_TOO_LATE = "The answer from Shopee was lost and the slot started without products."
const GONE = "It was deleted on Shopee."
export const SELLER_CENTRE = "A flash sale made in Seller Centre is in this slot."
/** Slots are asked for from a little after the moment of asking: Shopee only lists slots still to come. */
const ASK_AHEAD_MS = 60_000

export type FlashShop = {
  flash: FlashClient
  /** What the options of these listings cost now. */
  prices: (itemIds: number[]) => Promise<ModelPrice[]>
  discounts: () => Promise<Discount[]>
}
export type FlashDeps = {
  store: FlashStore
  now: () => Date
  /** Null while the saved token is not usable. It never refreshes the token. */
  connect: () => Promise<FlashShop | null>
  models: () => Promise<OfferModel[]>
}
export type FlashRunResult = { status: RunStatus; booked: number; rebooked: number; switchedOff: number; message?: string }

const slotOf = (row: SavedSession): Slot => ({ timeslotId: row.timeslotId, start: row.start, end: row.end })

/**
 * One hourly run: adopt sessions whose answer was lost, fix booked sessions
 * whose price changed, book the free slots of the next 36 hours, and keep
 * their results. Sessions made in Seller Centre are never touched.
 */
export async function runFlashSales(deps: FlashDeps): Promise<FlashRunResult> {
  const { store } = deps
  const now = deps.now()
  const settings = await store.settings()
  const runId = await store.runStarted(now)
  const counts = { booked: 0, rebooked: 0, switchedOff: 0 }
  const finish = async (status: RunStatus, message?: string): Promise<FlashRunResult> => {
    await store.runFinished(runId, status, message ?? null, deps.now())
    return { status, ...counts, ...(message === undefined ? {} : { message }) }
  }
  const isOn = async () => (await store.settings()).enabled

  try {
    if (!settings.enabled) {
      // Sessions booked before the switch went off (for example during a run) are taken off here.
      const rows = await store.sessions(now)
      if (stillOn(rows, now).length === 0) return finish("off")
      const shop = await deps.connect()
      if (!shop) return finish("off", "Booked slots are still on Shopee: Shopee is not connected right now.")
      const kept = await takeOff(rows, shop.flash, store, now)
      return finish("off", kept.length === 0 ? undefined : `Shopee kept ${kept.length} booked ${kept.length === 1 ? "slot" : "slots"}. ${kept[0]}`)
    }

    const shop = await deps.connect()
    if (!shop) return finish("failed", "Shopee is not connected right now.")
    const { flash } = shop

    const models = await deps.models()
    const itemIds = [...new Set(settings.modelIds.flatMap((id) => models.filter((m) => m.modelId === id).map((m) => m.itemId)))]
    const prices = itemIds.length > 0 ? await shop.prices(itemIds) : []
    const discounts = await shop.discounts()
    const minDiscountPercent = await flash.minDiscountPercent()
    const plan = (slot: Slot) => planItems({ models, prices, discounts, settings, minDiscountPercent, slot })

    const since = new Date(now.getTime() - RESULTS_MS)
    const horizon = new Date(now.getTime() + HORIZON_MS)
    const lead = now.getTime() + LEAD_MS
    const onShopee = await flash.list(since, horizon)
    const live = onShopee.filter((session) => session.status !== DELETED)

    /** Adds the options, reads them back, and switches off any that Shopee saved differently. */
    async function fill(flashSaleId: number, items: FlashItem[]): Promise<FlashItem[]> {
      const refused = new Map((await flash.add(flashSaleId, items)).map((failed) => [failed.modelId, failed.reason]))
      const back = new Map((await flash.read(flashSaleId)).map((saved) => [saved.modelId, saved]))
      const wrong: FlashItem[] = []
      const done = items.map((item): FlashItem => {
        if (item.result !== "on") return item
        const saved = back.get(item.modelId)
        if (!saved?.on) return { ...item, result: "refused", reason: refused.get(item.modelId) ?? saved?.reason ?? NOT_SAVED }
        if (saved.price !== item.flashPrice || saved.stock !== item.stock) {
          wrong.push(item)
          return { ...item, result: "switched_off", reason: SAVED_ELSE }
        }
        return item
      })
      if (wrong.length > 0) await flash.switchOffItems(flashSaleId, wrong)
      return done
    }

    /**
     * Fills a session and marks the slot booked. When Shopee refuses the products
     * as a whole, the empty session is deleted and the slot is tried again next hour.
     */
    async function finishBooking(timeslotId: number, flashSaleId: number, items: FlashItem[]): Promise<boolean> {
      try {
        await store.update(timeslotId, { state: "booked", items: await fill(flashSaleId, items), message: null }, now)
        return true
      } catch (error) {
        if (!isRefusal(error)) throw error
        const message = explain(error, "flash sale")
        const deleted = await onRefusal(timeslotId, () => flash.remove(flashSaleId))
        await store.update(timeslotId, { state: "failed", items, message, ...(deleted ? { flashSaleId: null } : {}) }, now)
        return false
      }
    }

    /** Switches off options in a session, each with its reason. */
    async function switchOffSome(row: SavedSession, flashSaleId: number, off: { item: FlashItem; reason: string }[]): Promise<void> {
      if (off.length === 0) return
      if (!(await onRefusal(row.timeslotId, () => flash.switchOffItems(flashSaleId, off.map(({ item }) => item))))) return
      const reasons = new Map(off.map(({ item, reason }) => [item.modelId, reason]))
      const items = row.items.map((item): FlashItem => {
        const reason = reasons.get(item.modelId)
        return reason === undefined ? item : { ...item, result: "switched_off", reason }
      })
      await store.update(row.timeslotId, { items }, now)
      counts.switchedOff += off.length
    }

    /** Shopee's refusals are written on the slot and the run goes on; anything else stops it. */
    async function onRefusal(timeslotId: number, action: () => Promise<void>): Promise<boolean> {
      try {
        await action()
        return true
      } catch (error) {
        if (!isRefusal(error)) throw error
        await store.update(timeslotId, { message: explain(error, "flash sale") }, now)
        return false
      }
    }

    async function book(slot: Slot): Promise<boolean> {
      if (!(await isOn())) return false
      const items = plan(slot)
      await store.noteBooking(slot, now)
      if (!items.some((item) => item.result === "on")) {
        await store.update(slot.timeslotId, { state: "failed", items, message: NOTHING_IN }, now)
        return false
      }
      let flashSaleId: number
      try {
        flashSaleId = await flash.create(slot.timeslotId)
      } catch (error) {
        if (!isRefusal(error)) throw error
        await store.update(slot.timeslotId, { state: "failed", items, message: explain(error, "flash sale") }, now)
        return false
      }
      await store.update(slot.timeslotId, { flashSaleId }, now)
      return finishBooking(slot.timeslotId, flashSaleId, items)
    }

    // 1. A slot noted but not finished: Shopee may have made it while its answer was lost.
    for (const row of await store.sessions(since)) {
      if (row.state !== "booking") continue
      const found = live.find((s) => s.timeslotId === row.timeslotId && (row.flashSaleId === null || s.flashSaleId === row.flashSaleId))
      // Without a saved ID, a session counts as the dashboard's only while it holds nothing but the chosen options.
      const ours = found && (row.flashSaleId !== null || (await flash.read(found.flashSaleId)).every((saved) => settings.modelIds.includes(saved.modelId)))
      if (found && !ours) {
        await store.update(row.timeslotId, { state: "failed", message: SELLER_CENTRE }, now)
      } else if (found && row.start.getTime() > lead) {
        await store.update(row.timeslotId, { flashSaleId: found.flashSaleId }, now)
        await finishBooking(row.timeslotId, found.flashSaleId, plan(slotOf(row)))
      } else if (found) {
        await store.update(row.timeslotId, { flashSaleId: found.flashSaleId, state: "failed", message: LOST_TOO_LATE }, now)
      } else {
        await store.update(row.timeslotId, { state: row.flashSaleId === null ? "failed" : "removed", message: row.flashSaleId === null ? LOST : GONE }, now)
      }
    }

    // 2. Booked sessions whose price without the flash sale changed.
    for (const row of await store.sessions(since)) {
      if (row.state !== "booked" || row.flashSaleId === null || row.end <= now) continue
      const flashSaleId = row.flashSaleId
      if (!live.some((s) => s.flashSaleId === flashSaleId)) {
        await store.update(row.timeslotId, { state: "removed", message: GONE }, now)
        continue
      }
      const fresh = plan(slotOf(row))
      if (row.start.getTime() > lead) {
        // Not started: a new price means booking it again; an option that may no longer go in is only switched off.
        if (stalePrices(row.items, fresh).length > 0) {
          if (!(await onRefusal(row.timeslotId, () => flash.remove(flashSaleId)))) continue
          await store.update(row.timeslotId, { state: "removed" }, now)
          if (await book(slotOf(row))) counts.rebooked++
        } else {
          await switchOffSome(row, flashSaleId, noLongerIn(row.items, fresh))
        }
        continue
      }
      // Running, or about to: an option may only stay on while it is still below the price without it.
      const wrong = row.items.filter((item) => {
        const now = fresh.find((f) => f.modelId === item.modelId)
        return item.result === "on" && !(now && now.basePrice > item.flashPrice)
      })
      await switchOffSome(row, flashSaleId, wrong.map((item) => ({ item, reason: PRICE_CHANGED })))
    }

    // 3. Free slots. A slot with any session on Shopee, the dashboard's or one from Seller Centre, is not free.
    const taken = new Set(live.map((session) => session.timeslotId))
    const open = await flash.slots(new Date(deps.now().getTime() + ASK_AHEAD_MS), horizon)
    for (const slot of slotsToBook(open, await store.sessions(since), now)) {
      if (taken.has(slot.timeslotId)) continue
      if (await book(slot)) counts.booked++
    }

    // 4. Results: clicks and reminders, and once a session is over, how many pieces are left.
    for (const row of await store.sessions(since)) {
      if (row.state !== "booked" || row.flashSaleId === null) continue
      const session = onShopee.find((s) => s.flashSaleId === row.flashSaleId)
      const change: Parameters<FlashStore["update"]>[1] = {}
      if (session && (session.clicks !== row.clicks || session.reminders !== row.reminders)) {
        change.clicks = session.clicks
        change.reminders = session.reminders
      }
      if (row.end <= now && row.items.some((item) => item.result === "on" && item.left === null)) {
        const back = new Map((await flash.read(row.flashSaleId)).map((saved) => [saved.modelId, saved.stock]))
        change.items = row.items.map((item) => (item.result === "on" ? { ...item, left: back.get(item.modelId) ?? item.stock } : item))
      }
      if (Object.keys(change).length > 0) await store.update(row.timeslotId, change, now)
    }

    // Switched off while this run was booking: take off what is still on.
    if (!(await isOn())) await takeOff(await store.sessions(now), flash, store, now)

    return finish("ok")
  } catch (error) {
    logProblem("Flash sale run", error)
    return finish("failed", explain(error, "flash sale"))
  }
}
