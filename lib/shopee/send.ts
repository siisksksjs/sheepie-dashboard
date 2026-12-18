import { explain, firstThatWorks, isRefusal, logProblem, type OfferKind } from "./problems"

/** A voucher or bundle that is scheduled or running on Shopee. */
export type OpenOnShopee = { id: number; name: string; start: Date }
export type Remote = {
  listOpen: () => Promise<OpenOnShopee[]>
  end: (id: number) => Promise<void>
  /** Only works before it starts. */
  remove: (id: number) => Promise<void>
}
/**
 * failed: nothing is left on Shopee. unclear: something may be, so a person
 * has to look or press Stop.
 */
export type SendResult = { state: "live" | "failed" | "unclear"; id: number | null; message: string | null }
type Known = { remote: Remote; takenIds: () => Promise<Set<number>> }
type Named = { name: string; start: Date }

export const second = (date: Date) => Math.floor(date.getTime() / 1000)

/** Deleted before it starts, ended after. Trying both covers one that starts right now. */
function takeOff(id: number, started: boolean, remote: Remote): Promise<void> {
  const ways = [() => remote.remove(id), () => remote.end(id)]
  return firstThatWorks(started ? ways.reverse() : ways)
}

/** The one whose ID was never saved. Those that belong to other saved ones are not candidates. */
async function find({ name, start }: Named, remote: Remote, taken: ReadonlySet<number>): Promise<number | null> {
  return (await remote.listOpen()).find((open) => !taken.has(open.id) && open.name === name && second(open.start) === second(start))?.id ?? null
}

/**
 * Makes a voucher or bundle with `create` and finishes it with `complete`,
 * which must read it back and throw when it is not exactly as approved. Then
 * it is taken off again. `onCreated` must save the ID, so it can still be
 * found if this is cut off.
 */
export async function send(
  what: OfferKind,
  named: Named,
  { remote, takenIds, onCreated, create, complete }: Known & {
    onCreated: (id: number) => Promise<void>
    create: () => Promise<number>
    complete: (id: number) => Promise<void>
  }
): Promise<SendResult> {
  let before: OpenOnShopee[]
  try {
    before = await remote.listOpen()
  } catch (error) {
    logProblem(`Sending a ${what}, checking the open ones`, error)
    return { state: "failed", id: null, message: explain(error, what) }
  }

  let id: number | null = null
  try {
    id = await create()
    await onCreated(id)
    await complete(id)
    return { state: "live", id, message: null }
  } catch (error) {
    logProblem(id === null ? `Sending a ${what}, making it` : `Sending a ${what}, checking it`, error)
    const message = explain(error, what)
    if (id === null && isRefusal(error)) return { state: "failed", id: null, message }
    try {
      // Without an answer, it may still have been made.
      id ??= await find(named, remote, new Set([...before.map((open) => open.id), ...(await takenIds())]))
      if (id === null) throw error
      await takeOff(id, false, remote)
      return { state: "failed", id: null, message }
    } catch {
      // It can show up late, and works as soon as it does.
      // Never "failed" here: that would drop the Stop button of one that may start.
      return { state: "unclear", id, message: `${message} It may still be on Shopee.` }
    }
  }
}

/** Resolves when it is off Shopee. False when Shopee does not show it, so it was never made or comes late. */
export async function stop(offer: Named & { id: number | null }, { remote, takenIds, now }: Known & { now: () => Date }): Promise<boolean> {
  const id = offer.id ?? (await find(offer, remote, await takenIds()))
  if (id === null) return false
  try {
    await takeOff(id, offer.start <= now(), remote)
  } catch (problem) {
    // Someone may have ended it in Seller Centre already.
    if ((await remote.listOpen()).some((open) => open.id === id)) throw problem
  }
  return true
}
