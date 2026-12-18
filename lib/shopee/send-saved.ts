import { offerStatus, type OfferState } from "@/lib/grow/extras"
import { formatMoment } from "@/lib/grow/format"
import { NO_CONNECTION, type ServiceResult } from "./extras/service"
import { explain, type OfferKind } from "./problems"

/** What is saved about every voucher and bundle. */
export type Saved = {
  id: string
  name: string
  startAt: string
  endAt: string
  createdAt: string
  state: OfferState
  message: string | null
  stoppedAt: string | null
}
type Outcome = Pick<Saved, "state" | "message">
export interface SavedStore<S extends Saved, Change> {
  /** False when one with this ID is already saved. */
  add(saved: S): Promise<boolean>
  get(id: string): Promise<S | null>
  update(id: string, change: Change | Partial<Pick<Saved, "state" | "message" | "stoppedAt">>): Promise<void>
  log(id: string, who: string, what: string): Promise<void>
}

/** One that does not show up within this time was never made. */
const LATE_MS = 10 * 60_000

export const failed = (error: string): { success: false; error: string } => ({ success: false, error })

/** Saves an approved voucher or bundle and sends it. Each ID is sent once. */
export async function sendApproved<S extends Saved, Change, Client>(
  what: OfferKind,
  saved: S,
  who: string,
  deps: { store: SavedStore<S, Change>; connect: () => Promise<Client | null> },
  publish: (client: Client) => Promise<Change & Outcome>
): Promise<ServiceResult> {
  const { id, name, startAt } = saved
  const client = await deps.connect()
  if (!client) return failed(NO_CONNECTION)
  if (!(await deps.store.add(saved))) return failed(`This ${what} was already sent. Look at it in the list.`)
  await deps.store.log(id, who, "Approved")

  const result = await publish(client)
  await deps.store.update(id, result)
  if (result.state === "live") {
    await deps.store.log(id, who, "On Shopee")
    return { success: true, message: `${name} is on Shopee. It starts ${formatMoment(startAt)}.` }
  }
  await deps.store.log(id, who, `${result.state === "failed" ? "Not sent" : "Not clear if sent"}: ${result.message}`)
  return { ...failed(result.message ?? `The ${what} was not sent.`), ...(result.state === "failed" ? { canResend: true } : {}) }
}

/** Takes one off Shopee. Also cleans up one that may be half there. `takeOff` is false when Shopee does not show it. */
export async function stopSaved<S extends Saved, Change, Client>(
  what: OfferKind,
  id: unknown,
  who: string,
  deps: { store: SavedStore<S, Change>; connect: () => Promise<Client | null>; now: () => Date },
  takeOff: (saved: S, client: Client) => Promise<boolean>
): Promise<ServiceResult> {
  const saved = typeof id === "string" ? await deps.store.get(id) : null
  if (!saved) return failed(`This ${what} no longer exists. Reload the page.`)
  const status = offerStatus(saved, deps.now())
  if (status === "sending") return failed(`This ${what} is still being sent. Try again in a few minutes.`)
  if (status !== "running" && status !== "scheduled" && status !== "unclear") return failed(`This ${what} is already over.`)
  const client = await deps.connect()
  if (!client) return failed(`The ${what} is not stopped: there is no connection to Shopee right now. Stop it in Seller Centre.`)
  let found: boolean
  try {
    found = await takeOff(saved, client)
  } catch (error) {
    return failed(`The ${what} is not stopped. ${explain(error, what)} Try again, or stop it in Seller Centre.`)
  }
  const sure = new Date(Date.parse(saved.createdAt) + LATE_MS)
  if (!found && deps.now() < sure) {
    return failed(`Shopee does not show this ${what}, but it may still come. Press Stop again after ${formatMoment(sure.toISOString())}.`)
  }
  await deps.store.update(saved.id, { state: "stopped", stoppedAt: deps.now().toISOString(), message: null })
  await deps.store.log(saved.id, who, "Stopped")
  return { success: true, message: `${saved.name} is stopped.` }
}
