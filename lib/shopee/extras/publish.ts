import { formatMoment } from "@/lib/grow/format"
import { explain, firstThatWorks, isRefusal, logProblem, OfferProblem } from "../problems"
import type { DealRead, ExtrasClient, OpenDeal } from "./client"

export type OfferToSend = {
  name: string
  start: Date
  end: Date
  perOrder: number
  /** Set for a gift deal, null for checkout extras. */
  minSpend: number | null
  mainItemIds: number[]
  extras: { itemId: number; modelId: number; price: number }[]
}
/**
 * failed: nothing is left on Shopee. unclear: something may be, so a person
 * has to look or press Stop. `dealId` is null when there is no known deal.
 */
export type SendResult = { state: "live" | "failed" | "unclear"; dealId: number | null; message: string | null }

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

function difference(offer: OfferToSend, deal: DealRead): string | null {
  const second = (date: Date) => Math.floor(date.getTime() / 1000)
  if (deal.kind !== (offer.minSpend === null ? "extra" : "gift")) return "the kind of deal"
  if (deal.minSpend !== offer.minSpend) return "the lowest spend"
  if (second(deal.start) !== second(offer.start) || second(deal.end) !== second(offer.end)) return "the dates"
  if (deal.perOrder !== offer.perOrder) return "the number per order"
  if (!sameSet(deal.mainItemIds.map(String), offer.mainItemIds.map(String))) return "the main products"
  const wanted = offer.extras.map((extra) => `${extra.itemId}:${extra.modelId}:${extra.price}:${offer.perOrder}`)
  return sameSet(deal.extras.map((extra) => `${extra.itemId}:${extra.modelId}:${extra.price}:${extra.limit}`), wanted) ? null : offer.minSpend === null ? "the extras and their prices" : "the gifts"
}

async function refuseOverlap(offer: OfferToSend, open: OpenDeal[], client: ExtrasClient): Promise<void> {
  const items = new Set([...offer.mainItemIds, ...offer.extras.map((extra) => extra.itemId)])
  for (const deal of open) {
    if (deal.start >= offer.end || deal.end <= offer.start) continue
    if (!(await client.dealItemIds(deal.dealId)).some((id) => items.has(id))) continue
    throw new OfferProblem(
      `"${deal.name}" on Shopee already uses one of these products until ${formatMoment(deal.end.toISOString())}. ` +
        "Stop that one first, or pick other dates."
    )
  }
}

/**
 * Takes a deal off Shopee: deleted before it starts, ended after. Trying both
 * covers a deal that starts right now. Resolves only when Shopee did one of them.
 */
function removeDeal(dealId: number, started: boolean, client: ExtrasClient): Promise<void> {
  const ways = [() => client.deleteDeal(dealId), () => client.endDeal(dealId)]
  return firstThatWorks(started ? ways.reverse() : ways)
}

const isSame = (deal: OpenDeal, offer: { name: string; start: Date }) =>
  deal.name === offer.name && Math.floor(deal.start.getTime() / 1000) === Math.floor(offer.start.getTime() / 1000)

/** The deal of an offer whose ID was never saved. Deals of other saved offers are not candidates. */
async function findDeal(offer: { name: string; start: Date }, client: ExtrasClient, taken: ReadonlySet<number>): Promise<number | null> {
  return (await client.listOpenDeals()).find((deal) => !taken.has(deal.dealId) && isSame(deal, offer))?.dealId ?? null
}

/**
 * Puts an offer on Shopee and reads it back. Anything that is not exactly as
 * approved is taken off again before it can start. `onCreated` must save the
 * deal's ID, so it can still be found if this is cut off. `takenIds` are the
 * deals that belong to other saved offers.
 */
export async function publishOffer(
  offer: OfferToSend,
  { client, onCreated, takenIds }: { client: ExtrasClient; onCreated: (dealId: number) => Promise<void>; takenIds: () => Promise<Set<number>> }
): Promise<SendResult> {
  let before: OpenDeal[]
  try {
    before = await client.listOpenDeals()
    await refuseOverlap(offer, before, client)
  } catch (error) {
    logProblem("Checkout offer, checking open deals", error)
    return { state: "failed", dealId: null, message: explain(error) }
  }

  let dealId: number | null = null
  try {
    dealId = await client.createDeal(offer)
    await onCreated(dealId)
    await client.addMainItems(dealId, offer.mainItemIds)
    await client.addExtras(dealId, offer.extras.map((extra) => ({ ...extra, limit: offer.perOrder })))
    const changed = difference(offer, await client.readDeal(dealId))
    if (changed) throw new OfferProblem(`Shopee did not save ${changed} as approved, so the offer was taken off again.`)
    return { state: "live", dealId, message: null }
  } catch (error) {
    logProblem(dealId === null ? "Checkout offer, making the deal" : "Checkout offer, filling the deal", error)
    const message = explain(error)
    if (dealId === null && isRefusal(error)) return { state: "failed", dealId: null, message }
    try {
      // Without an answer, the deal may still have been made.
      dealId ??= await findDeal(offer, client, new Set([...before.map((deal) => deal.dealId), ...(await takenIds())]))
      if (dealId !== null) await removeDeal(dealId, false, client)
      return { state: "failed", dealId: null, message }
    } catch {
      // Never "failed" here: that would drop the ID and the Stop button of a deal that may start.
      return { state: "unclear", dealId, message: `${message} It may still be on Shopee.` }
    }
  }
}

/** Resolves when the offer is off Shopee, also when it was never there. */
export async function stopOffer(
  offer: { dealId: number | null; name: string; start: Date },
  { client, now, takenIds }: { client: ExtrasClient; now: () => Date; takenIds: () => Promise<Set<number>> }
): Promise<void> {
  const dealId = offer.dealId ?? (await findDeal(offer, client, await takenIds()))
  if (dealId === null) return
  try {
    await removeDeal(dealId, offer.start <= now(), client)
  } catch (problem) {
    // Someone may have stopped it in Seller Centre already.
    if ((await client.listOpenDeals()).some((deal) => deal.dealId === dealId)) throw problem
  }
}
