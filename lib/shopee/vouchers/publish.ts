import { OfferProblem } from "../problems"
import { second, send, stop, type Remote } from "../send"
import type { VoucherClient, VoucherRead, VoucherTerms } from "./client"

/** `code` is what buyers type, once Shopee said it. See `SendResult` for the states. */
export type VoucherResult = { state: "live" | "failed" | "unclear"; voucherId: number | null; code: string | null; message: string | null }
type Deps = { client: VoucherClient; takenIds: () => Promise<Set<number>> }

function difference(terms: VoucherTerms, saved: VoucherRead): string | null {
  if (second(saved.start) !== second(terms.start) || second(saved.end) !== second(terms.end)) return "the dates"
  if (saved.percent !== terms.percent || saved.amount !== terms.amount) return "the discount"
  if (saved.minSpend !== terms.minSpend) return "the lowest spend"
  if (saved.quantity !== terms.quantity) return "the number of uses"
  if (saved.shown !== terms.shown) return "who can see it"
  const items = (itemIds: number[] | null) => (itemIds === null ? "all" : [...itemIds].sort((a, b) => a - b).join())
  return items(saved.itemIds) === items(terms.itemIds) ? null : "the products"
}

const remoteOf = (client: VoucherClient): Remote => ({
  listOpen: async () => (await client.listOpen()).map(({ voucherId, name, start }) => ({ id: voucherId, name, start })),
  end: client.end,
  remove: client.remove,
})

/** Puts a voucher on Shopee and reads it back. One that is not exactly as approved is taken off again. */
export async function publishVoucher(
  terms: VoucherTerms,
  { client, takenIds, onCreated }: Deps & { onCreated: (voucherId: number) => Promise<void> }
): Promise<VoucherResult> {
  let code: string | null = null
  const { state, id, message } = await send("voucher", terms, {
    remote: remoteOf(client),
    takenIds,
    onCreated,
    create: () => client.create(terms),
    complete: async (voucherId) => {
      const saved = await client.read(voucherId)
      const changed = difference(terms, saved)
      if (changed) throw new OfferProblem(`Shopee did not save ${changed} as approved, so the voucher was taken off again.`)
      code = saved.code || null
    },
  })
  return { state, voucherId: id, code, message }
}

/** Resolves when the voucher is off Shopee. False when Shopee does not show it, so it was never made or comes late. */
export function stopVoucher(
  { voucherId, name, start }: { voucherId: number | null; name: string; start: Date },
  { client, ...deps }: Deps & { now: () => Date }
): Promise<boolean> {
  return stop({ id: voucherId, name, start }, { remote: remoteOf(client), ...deps })
}
