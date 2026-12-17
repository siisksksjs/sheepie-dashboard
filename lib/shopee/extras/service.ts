import { checkDraft, offerStatus, parseDraft, resolveStart, type ExtrasCatalog, type OfferState, type OpenOffer } from "@/lib/grow/extras"
import type { SentExtra } from "@/lib/grow/extras-query"
import { formatMoment } from "@/lib/grow/format"
import { parseSettings, type GrowSettings } from "@/lib/grow/settings"
import { formatCurrency } from "@/lib/utils"
import { explain } from "../problems"
import type { ExtrasClient } from "./client"
import { publishOffer, stopOffer } from "./publish"

export type StoredOffer = {
  id: string
  name: string
  mainItems: { itemId: number; label: string }[]
  extras: SentExtra[]
  perOrder: number
  /** Null for checkout extras. */
  minSpend: number | null
  startAt: string
  endAt: string
  createdAt: string
  state: OfferState
  dealId: number | null
  message: string | null
  stoppedAt: string | null
}
export type OfferChange = Partial<Pick<StoredOffer, "state" | "dealId" | "message" | "stoppedAt">>

export interface ExtrasStore {
  /** False when an offer with this ID is already saved. */
  add(offer: StoredOffer): Promise<boolean>
  get(id: string): Promise<StoredOffer | null>
  update(id: string, change: OfferChange): Promise<void>
  /** The Shopee deals of all saved offers. */
  dealIds(): Promise<number[]>
  /** `offerId` is null for a change of the settings. */
  log(offerId: string | null, who: string, what: string): Promise<void>
  saveSettings(settings: GrowSettings): Promise<void>
}
export type ServiceDeps = {
  store: ExtrasStore
  /** Null while there is no usable Shopee token. */
  connect: () => Promise<ExtrasClient | null>
  load: () => Promise<{ catalog: ExtrasCatalog; open: OpenOffer[] }>
  now: () => Date
}
/** `canResend` means nothing is left on Shopee, so it may be sent again under a new ID. */
export type ServiceResult = { success: true; message: string } | { success: false; error: string; canResend?: boolean }

export const NO_CONNECTION = "The connection to Shopee is being renewed. Try again in 15 minutes."
const failed = (error: string): { success: false; error: string } => ({ success: false, error })

/** Checks an offer again, saves it and puts it on Shopee. Each ID is sent once. */
export async function approveOffer(input: unknown, who: string, deps: ServiceDeps): Promise<ServiceResult> {
  const draft = parseDraft(input)
  if (!draft) return failed("This offer is not complete. Reload the page and try again.")
  const { catalog, open } = await deps.load()
  const now = deps.now()
  const errors = checkDraft(draft, catalog, open, now)
  if (errors.length > 0) return failed(errors.join(" "))
  const client = await deps.connect()
  if (!client) return failed(NO_CONNECTION)

  const offer: StoredOffer = {
    id: draft.id,
    name: draft.name,
    mainItems: draft.mainItemIds.map((itemId) => ({ itemId, label: catalog.listings.find((row) => row.itemId === itemId)!.label })),
    extras: draft.extras.map((extra) => {
      const option = catalog.options.find((row) => row.itemId === extra.itemId && row.modelId === extra.modelId)!
      return { ...extra, label: option.label, normalPrice: option.price, cost: option.cost! }
    }),
    perOrder: draft.perOrder,
    minSpend: draft.minSpend,
    startAt: resolveStart(draft.startAt, now).toISOString(),
    endAt: new Date(draft.endAt).toISOString(),
    createdAt: now.toISOString(),
    state: "sending",
    dealId: null,
    message: null,
    stoppedAt: null,
  }
  if (!(await deps.store.add(offer))) return failed("This offer was already sent. Look at it in the list.")
  await deps.store.log(offer.id, who, "Approved")

  const result = await publishOffer(
    { ...draft, start: new Date(offer.startAt), end: new Date(offer.endAt) },
    { client, onCreated: (dealId) => deps.store.update(offer.id, { dealId }), takenIds: async () => new Set(await deps.store.dealIds()) }
  )
  await deps.store.update(offer.id, result)
  if (result.state === "live") {
    await deps.store.log(offer.id, who, "On Shopee")
    return { success: true, message: `${offer.name} is on Shopee. It starts ${formatMoment(offer.startAt)}.` }
  }
  await deps.store.log(offer.id, who, `${result.state === "failed" ? "Not sent" : "Not clear if sent"}: ${result.message}`)
  return { ...failed(result.message ?? "The offer was not sent."), ...(result.state === "failed" ? { canResend: true } : {}) }
}

/** Takes an offer off Shopee. Also cleans up one that may be half there. */
export async function stopSavedOffer(id: unknown, who: string, deps: ServiceDeps): Promise<ServiceResult> {
  const offer = typeof id === "string" ? await deps.store.get(id) : null
  if (!offer) return failed("This offer no longer exists. Reload the page.")
  const status = offerStatus(offer, deps.now())
  if (status === "sending") return failed("This offer is still being sent. Try again in a few minutes.")
  if (status !== "running" && status !== "scheduled" && status !== "unclear") return failed("This offer is already over.")
  const client = await deps.connect()
  if (!client) return failed("The offer is not stopped: there is no connection to Shopee right now. Stop it in Seller Centre.")
  try {
    await stopOffer(
      { dealId: offer.dealId, name: offer.name, start: new Date(offer.startAt) },
      { client, now: deps.now, takenIds: async () => new Set(await deps.store.dealIds()) }
    )
  } catch (error) {
    return failed(`The offer is not stopped. ${explain(error)} Try again, or stop it in Seller Centre.`)
  }
  await deps.store.update(offer.id, { state: "stopped", stoppedAt: deps.now().toISOString(), message: null })
  await deps.store.log(offer.id, who, "Stopped")
  return { success: true, message: `${offer.name} is stopped.` }
}

export async function updateSettings(input: unknown, who: string, deps: Pick<ServiceDeps, "store">): Promise<ServiceResult> {
  const settings = parseSettings(input)
  if (!settings) return failed("The fee must be 10 to 50%, and packaging 0 to 100.000 in whole rupiah.")
  await deps.store.saveSettings(settings)
  const percent = Math.round(settings.feeRate * 1000) / 10
  await deps.store.log(null, who, `Set the Shopee fee to ${percent}% and packaging to ${formatCurrency(settings.packagingCost)}`)
  return { success: true, message: "Saved. The safe prices are updated." }
}
