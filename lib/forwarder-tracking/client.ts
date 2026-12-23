import "server-only"

import { addDays } from "@/lib/grow/dates"
import { NOT_FOUND, parseReceipt, STEPS } from "@/lib/restock/tracking"
import type { RestockTrackingRow } from "@/lib/types/database.types"

type StepColumn = (typeof STEPS)[number]["column"]
/** Only what is known: what is missing must not wipe what an earlier reading found. */
type Found = Partial<Pick<RestockTrackingRow, StepColumn | "cartons" | "volume_m3" | "boxes">>

/** Antara's own tracking page reads it. It is not documented. */
const ADDRESS = "https://evatrack.com/api/v2/tracking/"
const MAX_BYTES = 200_000
const MAX_TEXT = 60
const MAX_BOX_SIZES = 100
/** For one box size: more would only be lines on the page. */
const MAX_NAMES = 10
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"]
/** 2 is only "being processed", and what 41 and 42 mean is not known. */
const FIELDS: Record<StepColumn, string[]> = {
  china_on: ["tgl_stat1"],
  container_on: ["tgl_stat3"],
  shipped_on: ["tgl_stat4"],
  jakarta_on: ["tgl_stat5"],
  jakarta_warehouse_on: ["tgl_stat6", "tgl_stat7", "tgl_stat8"],
  delivered_on: ["tgl_stat0"],
}
const UNREADABLE = "Antara's answer could not be read."
const NO_ANSWER = "Antara's tracking did not answer."
const TOO_SLOW = "Antara's tracking did not answer in time."

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value)

/** "Sabtu, 12 Desember 2026, 11:30", which is Jakarta time. */
function toDay(value: unknown): string | null {
  const [, day, name, year] = (typeof value === "string" && /^\p{L}+, (\d{1,2}) (\p{L}+) (\d{4}), \d{2}:\d{2}$/u.exec(value)) || []
  const month = MONTHS.indexOf(name) + 1
  if (month === 0 || Number(day) < 1 || Number(day) > 31) return null
  const date = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`
  // 30 February would move on to March.
  return addDays(`${date.slice(0, 7)}-01`, Number(day) - 1) === date ? date : null
}

const above0 = (value: unknown, max: number): number | null => (typeof value === "number" && value > 0 && value <= max ? value : null)
const count = (value: unknown) => (Number.isInteger(value) ? above0(value, 100_000) : null)
const centimetres = (value: unknown) => (typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? above0(Number(value), 10_000) : null)

function toCategories(names: unknown): string[] {
  if (!Array.isArray(names)) return []
  const texts = names.flatMap((name: unknown) => (typeof name === "string" ? name.replace(/[\s\p{C}]+/gu, " ").trim() || [] : []))
  // By whole characters: the database refuses half of one, and with it the whole reading.
  return [...new Set(texts.map((text) => [...text].slice(0, MAX_TEXT).join("")))].slice(0, MAX_NAMES)
}

/** Picks what we keep. The answer also names the buyer, the destination and the marking code: those stay here. */
function toFound(data: Fields, range: { from: string; to: string }): { found: Found; problem: string | null } {
  const found: Found = {}
  const leftOut = { "that cannot be read": [] as string[], "before the order date": [] as string[], "in the future": [] as string[] }
  for (const { column, label } of STEPS) {
    const days: string[] = []
    const problems = new Set<keyof typeof leftOut>()
    for (const value of FIELDS[column].map((field) => data[field])) {
      if (value === null) continue
      const day = toDay(value)
      if (day === null) problems.add("that cannot be read")
      else if (day < range.from) problems.add("before the order date")
      else if (day > range.to) problems.add("in the future")
      else days.push(day)
    }
    for (const why of problems) leftOut[why].push(label)
    if (days.length > 0) found[column] = days.sort()[0]
  }

  const cartons = count(data.carton)
  if (cartons !== null) found.cartons = cartons
  // 0.15000000000000002
  const volume = Number((above0(data.volume, 1_000) ?? 0).toFixed(6))
  if (volume > 0) found.volume_m3 = volume
  if (Array.isArray(data.remarks)) {
    found.boxes = data.remarks.filter(isFields).slice(0, MAX_BOX_SIZES).map((box) => ({
      categories: toCategories(box.nama_barang),
      length: centimetres(box.panjang), width: centimetres(box.lebar), height: centimetres(box.tinggi), cartons: count(box.jumlah_karton),
    }))
  }
  const sentences = Object.entries(leftOut).flatMap(([why, labels]) => (labels.length > 0 ? [`Left out a date ${why}: ${labels.join(", ")}.`] : []))
  return { found, problem: sentences.join(" ") || null }
}

/** Null when it is too long. */
async function readText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader()
  if (!reader) return ""
  const parts: Uint8Array[] = []
  let size = 0
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength
    if (size > MAX_BYTES) {
      await reader.cancel()
      return null
    }
    parts.push(part.value)
  }
  return Buffer.concat(parts).toString("utf8")
}

function parseJson(text: string | null): Fields {
  try {
    const json: unknown = JSON.parse(text ?? "")
    return isFields(json) ? json : {}
  } catch {
    return {}
  }
}

/**
 * Reads one receipt from the forwarder's public tracking. It never throws: `found` is null when the reading failed, and
 * `problem` then says why. A problem is always in our own words, because the answer names people. `range`: from the
 * order date to today.
 */
export async function readTracking(
  receipt: string, range: { from: string; to: string }, timeoutMs: number, fetcher: typeof fetch = fetch,
): Promise<{ found: Found | null; problem: string | null }> {
  const failed = (problem: string) => ({ found: null, problem })
  if (parseReceipt(receipt) !== receipt) return failed(NOT_FOUND)
  try {
    const response = await fetcher(`${ADDRESS}${receipt}`, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": "shipment-tracking/1.0" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    })
    const { data, message } = parseJson(await readText(response))
    if (message === "Receipt not found") return failed(NOT_FOUND)
    if (!response.ok) return failed(NO_ANSWER)
    const isTracking = isFields(data) && data.no_resi === receipt && Object.values(FIELDS).flat().some((field) => field in data)
    return isTracking ? toFound(data, range) : failed(UNREADABLE)
  } catch (problem) {
    // Not the problem itself: it can quote the answer.
    return failed((problem as Error | null)?.name === "TimeoutError" ? TOO_SLOW : NO_ANSWER)
  }
}
