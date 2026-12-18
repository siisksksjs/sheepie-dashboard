import type { ExtrasCatalog } from "@/lib/grow/extras"
import { quickStart } from "@/lib/grow/quick-dates"
import { checkVoucher, parseVoucher, type VoucherDraft } from "@/lib/grow/vouchers"
import type { ServiceResult } from "../extras/service"
import { failed, sendApproved, stopSaved, type Saved, type SavedStore } from "../send-saved"
import type { VoucherClient } from "./client"
import { publishVoucher, stopVoucher } from "./publish"

export type StoredVoucher = Saved & Pick<VoucherDraft, "code" | "shown" | "percent" | "amount" | "minSpend" | "quantity"> & {
  /** Null for the whole shop. */
  items: { itemId: number; label: string }[] | null
  voucherId: number | null
}
export type VoucherChange = Partial<Pick<StoredVoucher, "state" | "voucherId" | "code" | "message" | "stoppedAt">>

export interface VoucherStore extends SavedStore<StoredVoucher, VoucherChange> {
  /** The Shopee vouchers of all saved ones. */
  voucherIds(): Promise<number[]>
}
export type VoucherDeps = {
  store: VoucherStore
  /** Null while there is no usable Shopee token. */
  connect: () => Promise<VoucherClient | null>
  load: () => Promise<ExtrasCatalog>
  now: () => Date
}

const takenBy = (store: VoucherStore) => async () => new Set(await store.voucherIds())

/** Checks a voucher again, saves it and puts it on Shopee. Each ID is sent once. */
export async function approveVoucher(input: unknown, who: string, deps: VoucherDeps): Promise<ServiceResult> {
  const draft = parseVoucher(input)
  if (!draft) return failed("This voucher is not complete. Reload the page and try again.")
  const catalog = await deps.load()
  const now = deps.now()
  const errors = checkVoucher(draft, catalog, now)
  if (errors.length > 0) return failed(errors.join(" "))

  const { id, name, code, shown, percent, amount, minSpend, quantity } = draft
  const voucher: StoredVoucher = {
    id, name, code, shown, percent, amount, minSpend, quantity,
    items: draft.wholeShop
      ? null
      : draft.itemIds.map((itemId) => ({ itemId, label: catalog.listings.find((row) => row.itemId === itemId)!.label })),
    startAt: quickStart(draft.startAt, now).toISOString(),
    endAt: new Date(draft.endAt).toISOString(),
    createdAt: now.toISOString(),
    state: "sending",
    voucherId: null,
    message: null,
    stoppedAt: null,
  }
  return sendApproved("voucher", voucher, who, deps, async (client) => {
    const { code: fullCode, ...result } = await publishVoucher(
      {
        name, code, shown, percent, amount, minSpend, quantity,
        itemIds: draft.wholeShop ? null : draft.itemIds,
        start: new Date(voucher.startAt),
        end: new Date(voucher.endAt),
      },
      { client, onCreated: (voucherId) => deps.store.update(id, { voucherId }), takenIds: takenBy(deps.store) }
    )
    return { ...result, ...(fullCode === null ? {} : { code: fullCode }) }
  })
}

/** Takes a voucher off Shopee. Also cleans up one that may be half there. */
export function stopSavedVoucher(id: unknown, who: string, deps: VoucherDeps): Promise<ServiceResult> {
  return stopSaved("voucher", id, who, deps, ({ voucherId, name, startAt }, client: VoucherClient) =>
    stopVoucher({ voucherId, name, start: new Date(startAt) }, { client, now: deps.now, takenIds: takenBy(deps.store) })
  )
}
