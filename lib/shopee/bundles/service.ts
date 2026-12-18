import { checkBundle, parseBundle, type BundleDraft } from "@/lib/grow/bundles"
import type { ExtrasCatalog, OpenOffer } from "@/lib/grow/extras"
import { quickStart } from "@/lib/grow/quick-dates"
import type { ServiceResult } from "../extras/service"
import { stop } from "../send"
import { failed, sendApproved, stopSaved, type Saved, type SavedStore } from "../send-saved"
import type { BundleClient } from "./client"
import { publishBundle } from "./publish"

export type StoredBundle = Saved & Pick<BundleDraft, "tiers" | "maxSets"> & {
  items: { itemId: number; label: string }[]
  bundleId: number | null
}
export type BundleChange = Partial<Pick<StoredBundle, "state" | "bundleId" | "message" | "stoppedAt">>

export interface BundleStore extends SavedStore<StoredBundle, BundleChange> {
  /** The Shopee bundles of all saved ones. */
  bundleIds(): Promise<number[]>
}
export type BundleDeps = {
  store: BundleStore
  /** Null while there is no usable Shopee token. */
  connect: () => Promise<BundleClient | null>
  load: () => Promise<{ catalog: ExtrasCatalog; open: OpenOffer[] }>
  now: () => Date
}

const takenBy = (store: BundleStore) => async () => new Set(await store.bundleIds())

/** Checks a bundle again, saves it and puts it on Shopee. Each ID is sent once. */
export async function approveBundle(input: unknown, who: string, deps: BundleDeps): Promise<ServiceResult> {
  const draft = parseBundle(input)
  if (!draft) return failed("This bundle is not complete. Reload the page and try again.")
  const already = await deps.store.get(draft.id)
  if (already) return failed("This bundle was already sent. Look at it in the list.")
  const { catalog, open } = await deps.load()
  const now = deps.now()
  const errors = checkBundle(draft, catalog, open, now)
  if (errors.length > 0) return failed(errors.join(" "))

  const { id, name, itemIds, tiers, maxSets } = draft
  const bundle: StoredBundle = {
    id, name, tiers, maxSets,
    items: itemIds.map((itemId) => ({ itemId, label: catalog.listings.find((row) => row.itemId === itemId)!.label })),
    startAt: quickStart(draft.startAt, now).toISOString(),
    endAt: new Date(draft.endAt).toISOString(),
    createdAt: now.toISOString(),
    state: "sending",
    bundleId: null,
    message: null,
    stoppedAt: null,
  }
  return sendApproved("bundle", bundle, who, deps, async (client) => {
    const { id: bundleId, state, message } = await publishBundle(
      { name, itemIds, tiers, maxSets, start: new Date(bundle.startAt), end: new Date(bundle.endAt) },
      { client, onCreated: (made) => deps.store.update(id, { bundleId: made }), takenIds: takenBy(deps.store) }
    )
    return { state, bundleId, message }
  })
}

/** Takes a bundle off Shopee. Also cleans up one that may be half there. */
export function stopSavedBundle(id: unknown, who: string, deps: BundleDeps): Promise<ServiceResult> {
  return stopSaved("bundle", id, who, deps, ({ bundleId, name, startAt }, client: BundleClient) =>
    stop({ id: bundleId, name, start: new Date(startAt) }, { remote: client, now: deps.now, takenIds: takenBy(deps.store) })
  )
}
