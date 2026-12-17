import type { SupabaseClient } from "@supabase/supabase-js"

import type { StoredVoucher, VoucherChange, VoucherStore } from "./service"

const DUPLICATE = "23505"
const VOUCHERS = "shopee_vouchers"

type Row = {
  id: string
  name: string
  code: string
  items: StoredVoucher["items"]
  shown: StoredVoucher["shown"]
  percent: number | null
  amount: number | string
  min_spend: number | string
  quantity: number
  start_at: string
  end_at: string
  created_at: string
  state: StoredVoucher["state"]
  voucher_id: number | string | null
  message: string | null
  stopped_at: string | null
}

function check(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`Voucher store ${action} failed: ${error.message}`)
}

/** Needs the service client: signed-in users can only read this table. */
export function createVoucherStore(supabase: SupabaseClient): VoucherStore {
  return {
    async add(voucher) {
      const row: Row = {
        id: voucher.id,
        name: voucher.name,
        code: voucher.code,
        items: voucher.items,
        shown: voucher.shown,
        percent: voucher.percent,
        amount: voucher.amount,
        min_spend: voucher.minSpend,
        quantity: voucher.quantity,
        start_at: voucher.startAt,
        end_at: voucher.endAt,
        created_at: voucher.createdAt,
        state: voucher.state,
        voucher_id: voucher.voucherId,
        message: voucher.message,
        stopped_at: voucher.stoppedAt,
      }
      const { error } = await supabase.from(VOUCHERS).insert(row)
      if (error?.code === DUPLICATE) return false
      check("add", error)
      return true
    },

    async get(id) {
      const { data, error } = await supabase.from(VOUCHERS).select("*").eq("id", id).maybeSingle<Row>()
      check("get", error)
      if (!data) return null
      return {
        id: data.id,
        name: data.name,
        code: data.code,
        items: data.items,
        shown: data.shown,
        percent: data.percent,
        amount: Number(data.amount),
        minSpend: Number(data.min_spend),
        quantity: data.quantity,
        startAt: data.start_at,
        endAt: data.end_at,
        createdAt: data.created_at,
        state: data.state,
        voucherId: data.voucher_id === null ? null : Number(data.voucher_id),
        message: data.message,
        stoppedAt: data.stopped_at,
      }
    },

    async update(id, change: VoucherChange) {
      const row: Partial<Row> = {}
      if (change.state !== undefined) row.state = change.state
      if (change.voucherId !== undefined) row.voucher_id = change.voucherId
      if (change.code !== undefined) row.code = change.code
      if (change.message !== undefined) row.message = change.message
      if (change.stoppedAt !== undefined) row.stopped_at = change.stoppedAt
      const { error } = await supabase.from(VOUCHERS).update(row).eq("id", id)
      check("update", error)
    },

    async voucherIds() {
      const { data, error } = await supabase.from(VOUCHERS).select("voucher_id").not("voucher_id", "is", null)
      check("voucherIds", error)
      return (data ?? []).map((row) => Number(row.voucher_id))
    },

    async log(id, who, what) {
      const { error } = await supabase.from("shopee_extras_log").insert({ voucher_id: id, who, what })
      check("log", error)
    },
  }
}
