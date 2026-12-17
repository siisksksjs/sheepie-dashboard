import { explain, firstThatWorks, isRefusal, logProblem, OfferProblem } from "../problems"
import type { OpenShopeeVoucher, VoucherClient, VoucherRead, VoucherTerms } from "./client"

/**
 * failed: nothing is left on Shopee. unclear: something may be, so a person
 * has to look or press Stop. `code` is what buyers type, once Shopee said it.
 */
export type SendResult = { state: "live" | "failed" | "unclear"; voucherId: number | null; code: string | null; message: string | null }
type Deps = { client: VoucherClient; takenIds: () => Promise<Set<number>> }

const second = (date: Date) => Math.floor(date.getTime() / 1000)

function difference(terms: VoucherTerms, saved: VoucherRead): string | null {
  if (second(saved.start) !== second(terms.start) || second(saved.end) !== second(terms.end)) return "the dates"
  if (saved.percent !== terms.percent || saved.amount !== terms.amount) return "the discount"
  if (saved.minSpend !== terms.minSpend) return "the lowest spend"
  if (saved.quantity !== terms.quantity) return "the number of uses"
  if (saved.shown !== terms.shown) return "who can see it"
  const items = (itemIds: number[] | null) => (itemIds === null ? "all" : [...itemIds].sort((a, b) => a - b).join())
  return items(saved.itemIds) === items(terms.itemIds) ? null : "the products"
}

/** Deleted before it starts, ended after. Trying both covers one that starts right now. */
function takeOff(voucherId: number, started: boolean, client: VoucherClient): Promise<void> {
  const ways = [() => client.remove(voucherId), () => client.end(voucherId)]
  return firstThatWorks(started ? ways.reverse() : ways)
}

/** The voucher whose ID was never saved. Those of other saved vouchers are not candidates. */
async function find({ name, start }: Pick<VoucherTerms, "name" | "start">, client: VoucherClient, taken: ReadonlySet<number>): Promise<number | null> {
  const isSame = (voucher: OpenShopeeVoucher) => voucher.name === name && second(voucher.start) === second(start)
  return (await client.listOpen()).find((voucher) => !taken.has(voucher.voucherId) && isSame(voucher))?.voucherId ?? null
}

/**
 * Puts a voucher on Shopee and reads it back. One that is not exactly as
 * approved is taken off again. `onCreated` must save the ID, so the voucher
 * can still be found if this is cut off.
 */
export async function publishVoucher(
  terms: VoucherTerms,
  { client, takenIds, onCreated }: Deps & { onCreated: (voucherId: number) => Promise<void> }
): Promise<SendResult> {
  const failed = (message: string): SendResult => ({ state: "failed", voucherId: null, code: null, message })
  let before: OpenShopeeVoucher[]
  try {
    before = await client.listOpen()
  } catch (error) {
    logProblem("Voucher, checking open vouchers", error)
    return failed(explain(error, "voucher"))
  }

  let voucherId: number | null = null
  try {
    voucherId = await client.create(terms)
    await onCreated(voucherId)
    const saved = await client.read(voucherId)
    const changed = difference(terms, saved)
    if (changed) throw new OfferProblem(`Shopee did not save ${changed} as approved, so the voucher was taken off again.`)
    return { state: "live", voucherId, code: saved.code || null, message: null }
  } catch (error) {
    logProblem(voucherId === null ? "Voucher, making it" : "Voucher, checking it", error)
    const message = explain(error, "voucher")
    if (voucherId === null && isRefusal(error)) return failed(message)
    try {
      // Without an answer, the voucher may still have been made.
      voucherId ??= await find(terms, client, new Set([...before.map((voucher) => voucher.voucherId), ...(await takenIds())]))
      if (voucherId === null) throw error
      await takeOff(voucherId, false, client)
      return failed(message)
    } catch {
      // A voucher can show up late, and works as soon as it does.
      // Never "failed" here: that would drop the Stop button of a voucher that may start.
      return { state: "unclear", voucherId, code: null, message: `${message} It may still be on Shopee.` }
    }
  }
}

/** Resolves when the voucher is off Shopee. False when Shopee does not show it, so it was never made or comes late. */
export async function stopVoucher(
  voucher: { voucherId: number | null; name: string; start: Date },
  { client, takenIds, now }: Deps & { now: () => Date }
): Promise<boolean> {
  const voucherId = voucher.voucherId ?? (await find(voucher, client, await takenIds()))
  if (voucherId === null) return false
  try {
    await takeOff(voucherId, voucher.start <= now(), client)
  } catch (problem) {
    // Someone may have ended it in Seller Centre already.
    if ((await client.listOpen()).some((open) => open.voucherId === voucherId)) throw problem
  }
  return true
}
