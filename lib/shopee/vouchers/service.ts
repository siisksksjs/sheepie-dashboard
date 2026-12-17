import { offerStatus, type ExtrasCatalog, type OfferState } from "@/lib/grow/extras"
import { formatMoment } from "@/lib/grow/format"
import { checkVoucher, parseVoucher, voucherStart, type VoucherDraft } from "@/lib/grow/vouchers"
import { NO_CONNECTION, type ServiceResult } from "../extras/service"
import { explain } from "../problems"
import type { VoucherClient } from "./client"
import { publishVoucher, stopVoucher } from "./publish"

export type StoredVoucher = Pick<VoucherDraft, "id" | "name" | "code" | "shown" | "percent" | "amount" | "minSpend" | "quantity"> & {
  /** Null for the whole shop. */
  items: { itemId: number; label: string }[] | null
  startAt: string
  endAt: string
  createdAt: string
  state: OfferState
  voucherId: number | null
  message: string | null
  stoppedAt: string | null
}
export type VoucherChange = Partial<Pick<StoredVoucher, "state" | "voucherId" | "code" | "message" | "stoppedAt">>

export interface VoucherStore {
  /** False when a voucher with this ID is already saved. */
  add(voucher: StoredVoucher): Promise<boolean>
  get(id: string): Promise<StoredVoucher | null>
  update(id: string, change: VoucherChange): Promise<void>
  /** The Shopee vouchers of all saved ones. */
  voucherIds(): Promise<number[]>
  log(id: string, who: string, what: string): Promise<void>
}
export type VoucherDeps = {
  store: VoucherStore
  /** Null while there is no usable Shopee token. */
  connect: () => Promise<VoucherClient | null>
  load: () => Promise<ExtrasCatalog>
  now: () => Date
}

/** A voucher that does not show up within this time was never made. */
const LATE_MS = 10 * 60_000

const failed = (error: string): { success: false; error: string } => ({ success: false, error })

/** Checks a voucher again, saves it and puts it on Shopee. Each ID is sent once. */
export async function approveVoucher(input: unknown, who: string, deps: VoucherDeps): Promise<ServiceResult> {
  const draft = parseVoucher(input)
  if (!draft) return failed("This voucher is not complete. Reload the page and try again.")
  const catalog = await deps.load()
  const now = deps.now()
  const errors = checkVoucher(draft, catalog, now)
  if (errors.length > 0) return failed(errors.join(" "))
  const client = await deps.connect()
  if (!client) return failed(NO_CONNECTION)

  const { id, name, code, shown, percent, amount, minSpend, quantity } = draft
  const voucher: StoredVoucher = {
    id, name, code, shown, percent, amount, minSpend, quantity,
    items: draft.wholeShop
      ? null
      : draft.itemIds.map((itemId) => ({ itemId, label: catalog.listings.find((row) => row.itemId === itemId)!.label })),
    startAt: voucherStart(draft.startAt, now).toISOString(),
    endAt: new Date(draft.endAt).toISOString(),
    createdAt: now.toISOString(),
    state: "sending",
    voucherId: null,
    message: null,
    stoppedAt: null,
  }
  if (!(await deps.store.add(voucher))) return failed("This voucher was already sent. Look at it in the list.")
  await deps.store.log(id, who, "Approved")

  const { code: fullCode, ...result } = await publishVoucher(
    {
      name, code, shown, percent, amount, minSpend, quantity,
      itemIds: draft.wholeShop ? null : draft.itemIds,
      start: new Date(voucher.startAt),
      end: new Date(voucher.endAt),
    },
    {
      client,
      onCreated: (voucherId) => deps.store.update(id, { voucherId }),
      takenIds: async () => new Set(await deps.store.voucherIds()),
    }
  )
  await deps.store.update(id, { ...result, ...(fullCode === null ? {} : { code: fullCode }) })
  if (result.state === "live") {
    await deps.store.log(id, who, "On Shopee")
    return { success: true, message: `${name} is on Shopee. It starts ${formatMoment(voucher.startAt)}.` }
  }
  await deps.store.log(id, who, `${result.state === "failed" ? "Not sent" : "Not clear if sent"}: ${result.message}`)
  return { ...failed(result.message ?? "The voucher was not sent."), ...(result.state === "failed" ? { canResend: true } : {}) }
}

/** Takes a voucher off Shopee. Also cleans up one that may be half there. */
export async function stopSavedVoucher(id: unknown, who: string, deps: VoucherDeps): Promise<ServiceResult> {
  const voucher = typeof id === "string" ? await deps.store.get(id) : null
  if (!voucher) return failed("This voucher no longer exists. Reload the page.")
  const status = offerStatus(voucher, deps.now())
  if (status === "sending") return failed("This voucher is still being sent. Try again in a few minutes.")
  if (status !== "running" && status !== "scheduled" && status !== "unclear") return failed("This voucher is already over.")
  const client = await deps.connect()
  if (!client) return failed("The voucher is not stopped: there is no connection to Shopee right now. Stop it in Seller Centre.")
  let found: boolean
  try {
    found = await stopVoucher(
      { voucherId: voucher.voucherId, name: voucher.name, start: new Date(voucher.startAt) },
      { client, now: deps.now, takenIds: async () => new Set(await deps.store.voucherIds()) }
    )
  } catch (error) {
    return failed(`The voucher is not stopped. ${explain(error, "voucher")} Try again, or stop it in Seller Centre.`)
  }
  const sure = new Date(Date.parse(voucher.createdAt) + LATE_MS)
  if (!found && deps.now() < sure) {
    return failed(`Shopee does not show this voucher, but it may still come. Press Stop again after ${formatMoment(sure.toISOString())}.`)
  }
  await deps.store.update(voucher.id, { state: "stopped", stoppedAt: deps.now().toISOString(), message: null })
  await deps.store.log(voucher.id, who, "Stopped")
  return { success: true, message: `${voucher.name} is stopped.` }
}
