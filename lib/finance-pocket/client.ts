import "server-only"

import { createSign } from "node:crypto"

import { addDays, jakartaDate } from "@/lib/grow/dates"
import type { DayRange } from "@/lib/restock/plan-money"

export type FinancePocket = {
  balance: number; sharePercent: number; updatedAt: string
  incomeThrough: string
  /** How far the files reach that the balance contains. Null when every file is newer. */
  expensesThrough: string | null
  /** A file was uploaded after the balance was written, so the balance does not contain it yet. */
  isBeforeUpload: boolean
  /**
   * Finance's settings changed after the balance was written. An account may have joined Restock since, whose expenses
   * are in `expenses` but not in the balance.
   */
  isBeforeSettings: boolean
  /** The days whose expenses are in the balance and in `expenses`. */
  covered: DayRange[]
  nextSplitOn: string; nextSplitAmount: number; cashNow: number
  /** One row per day and Restock account: finance keeps no expense ids. */
  expenses: { ref: string; date: string; total: number }[]
}

const TOKEN_URL = "https://oauth2.googleapis.com/token"
const SCOPE = "https://www.googleapis.com/auth/datastore"
const DOCUMENTS = "https://firestore.googleapis.com/v1/projects/sheepie-finance/databases/(default)/documents/"
/** For the whole reading. */
const TIMEOUT_MS = 20_000
/** Finance's name for the group of accounts the Restock pocket pays. */
const RESTOCK_GROUP = "restock"

/** Firestore's own shape: each value names its type. */
type Fields = Record<string, unknown>
type Doc = { fields: Fields; updateTime: unknown }
type Value = { mapValue?: { fields?: Fields } | null; stringValue?: unknown; timestampValue?: unknown; integerValue?: unknown; doubleValue?: unknown }

const failure = (what: string) => new Error(`The finance pocket ${what}`)
const unusable = (name: string) => failure(`has no usable ${name}`)
const typed = (value: unknown) => (value ?? {}) as Value

function toMap(value: unknown, name: string): Fields {
  const { mapValue } = typed(value)
  if (typeof mapValue !== "object" || mapValue === null) throw unusable(name)
  // Firestore leaves `fields` out of an empty map.
  return mapValue.fields ?? {}
}

function toNumber(value: unknown, name: string): number {
  const { integerValue, doubleValue } = typed(value)
  // Integers come as text, and a double that is no number too.
  const number = typeof integerValue === "string" && /^-?\d+$/.test(integerValue) ? Number(integerValue) : doubleValue
  if (typeof number !== "number") throw unusable(name)
  return number
}

function toRupiah(value: unknown, name: string): number {
  const rupiah = Math.round(toNumber(value, name))
  if (!Number.isSafeInteger(rupiah)) throw unusable(name)
  return rupiah
}

function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) return false
  // 30 February would move on to March.
  return addDays(text, 0) === text
}

function toTime(value: unknown, name: string): string {
  const { stringValue, timestampValue } = typed(value)
  const time = stringValue ?? timestampValue
  // Without a zone it would be read in the server's own.
  if (typeof time !== "string" || !/^[\d-]{10}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(time)) throw unusable(name)
  if (!isDay(time.slice(0, 10)) || Number.isNaN(Date.parse(time))) throw unusable(name)
  return time
}

function toDay(value: unknown, name: string): string {
  const { stringValue, timestampValue } = typed(value)
  if (timestampValue !== undefined) return jakartaDate(new Date(toTime(value, name)))
  if (typeof stringValue !== "string" || !isDay(stringValue)) throw unusable(name)
  return stringValue
}

function restockAccounts(settings: Fields): Set<string> {
  const groups = Object.entries(toMap(settings.expenseMap, "expenseMap")).map(([account, value]) => {
    const { stringValue: group } = typed(value)
    if (typeof group !== "string") throw unusable("expenseMap")
    return { account, group }
  })
  return new Set(groups.filter(({ group }) => group === RESTOCK_GROUP).map(({ account }) => account))
}

/** One month's file: until when it was uploaded, how far it reaches and what the Restock accounts paid. */
function toMonth(month: string, fields: Fields, accounts: Set<string>) {
  const uploadedAt = toTime(fields.uploadedAt, "uploadedAt")
  const uploadedOn = jakartaDate(new Date(uploadedAt))
  const lastDay = addDays(`${addDays(`${month}-01`, 31).slice(0, 7)}-01`, -1)
  const through = uploadedOn < lastDay ? uploadedOn : lastDay
  const expenses = Object.entries(toMap(fields.dated, "dated"))
    .filter(([account]) => accounts.has(account))
    .flatMap(([account, days]) =>
      Object.entries(toMap(days, "dated")).map(([date, total]) => {
        if (!isDay(date)) throw unusable("dated")
        return { ref: `${date}|${account}`, date, total: toRupiah(total, "dated") }
      })
    )
    // A day the file does not cover could be in the other month's file too, or still change.
    .filter(({ date }) => date.startsWith(month) && date <= through)
  return { uploadedAt, from: `${month}-01`, through, expenses }
}

function toPocket({ fields: current }: Doc, settings: Doc, files: { month: string; doc: Doc | null }[]): FinancePocket {
  const restock = toMap(toMap(current.pockets, "pockets").restock, "pockets.restock")
  const sharePercent = toNumber(restock.percent, "pockets.restock.percent")
  if (sharePercent <= 0 || sharePercent > 100) throw unusable("pockets.restock.percent")
  const updatedAt = toTime(current.updatedAt, "updatedAt")

  const settingsUpdatedAt = toTime({ timestampValue: settings.updateTime ?? undefined }, "updateTime")

  const accounts = restockAccounts(settings.fields)
  const months = files.flatMap(({ month, doc }) => (doc ? [toMonth(month, doc.fields, accounts)] : []))
  if (months.length === 0) throw failure("has no expenses for this month and the last")
  // Finance uploads first and writes the pocket after. Until then the balance does not contain the file.
  const contained = months.filter(({ uploadedAt }) => Date.parse(uploadedAt) <= Date.parse(updatedAt))

  return {
    balance: toRupiah(restock.balance, "pockets.restock.balance"),
    sharePercent,
    updatedAt,
    incomeThrough: toDay(current.payoutsUploadedThrough, "payoutsUploadedThrough"),
    expensesThrough: contained.map(({ through }) => through).sort().at(-1) ?? null,
    isBeforeUpload: contained.length < months.length,
    isBeforeSettings: Date.parse(settingsUpdatedAt) > Date.parse(updatedAt),
    covered: contained.map(({ from, through }) => ({ from, to: through })),
    nextSplitOn: toDay(current.nextSplitDate, "nextSplitDate"),
    nextSplitAmount: toRupiah(current.restockOnNextSplitSoFar, "restockOnNextSplitSoFar"),
    cashNow: toRupiah(current.cashNow, "cashNow"),
    expenses: contained.flatMap(({ expenses }) => expenses),
  }
}

/** What the service account signs to ask for a token. */
function signedRequest(email: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000)
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url")
  const content = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
  try {
    return `${content}.${createSign("RSA-SHA256").update(content).sign(privateKey, "base64url")}`
  } catch {
    throw failure("needs a new key")
  }
}

/** Whether the server has what it takes to read finance's pocket. */
export const isFinancePocketConnected = (env: NodeJS.ProcessEnv): boolean =>
  Boolean(env.FINANCE_POCKET_CLIENT_EMAIL && env.FINANCE_POCKET_PRIVATE_KEY)

/** Reads the finance team's Restock pocket. It never writes there, and its errors never show the key or the token. */
export function createFinancePocketClient(
  env: NodeJS.ProcessEnv, fetcher: typeof fetch = fetch,
): { read(today: string): Promise<FinancePocket> } {
  const required = (name: string) => {
    const value = env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  const email = required("FINANCE_POCKET_CLIENT_EMAIL")
  // Hosting settings often keep the line breaks as "\n".
  const privateKey = required("FINANCE_POCKET_PRIVATE_KEY").replaceAll("\\n", "\n")

  /** The answer's JSON, or its status when it is not a good one. */
  async function call(url: string, init: RequestInit): Promise<{ json: unknown } | { status: number }> {
    try {
      const response = await fetcher(url, { ...init, cache: "no-store", redirect: "error" })
      return response.ok ? { json: await response.json() } : { status: response.status }
    } catch (problem) {
      // Not the problem itself: it can quote the token or the answer.
      throw failure((problem as Error | null)?.name === "TimeoutError" ? "did not answer in time" : "could not be read")
    }
  }

  async function getToken(signal: AbortSignal): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedRequest(email, privateKey),
    })
    const answer = await call(TOKEN_URL, { method: "POST", body, signal })
    if ("status" in answer) {
      throw failure([400, 401, 403].includes(answer.status) ? "needs a new key" : `answered with ${answer.status}`)
    }
    const token = (answer.json as { access_token?: unknown } | null)?.access_token
    if (typeof token !== "string" || token === "") throw failure("gave no token")
    return token
  }

  return {
    async read(today) {
      const signal = AbortSignal.timeout(TIMEOUT_MS)
      const headers = { authorization: `Bearer ${await getToken(signal)}` }

      /** Null for a document that does not exist. */
      async function find(path: string): Promise<Doc | null> {
        const answer = await call(`${DOCUMENTS}${path}`, { method: "GET", headers, signal })
        if (!("status" in answer)) {
          const fields = toMap({ mapValue: answer.json }, path)
          return { fields, updateTime: (answer.json as { updateTime?: unknown }).updateTime }
        }
        if (answer.status === 404) return null
        throw failure([401, 403].includes(answer.status) ? "needs a new key" : `answered with ${answer.status}`)
      }
      async function get(path: string): Promise<Doc> {
        const doc = await find(path)
        if (!doc) throw failure("answered with 404")
        return doc
      }
      const file = async (month: string) => ({ month, doc: await find(`months/${month}`) })

      const thisMonth = today.slice(0, 7)
      const [current, settings, ...files] = await Promise.all([
        get("pockets/current"),
        get("settings/main"),
        file(thisMonth),
        file(addDays(`${thisMonth}-01`, -1).slice(0, 7)),
      ])
      return toPocket(current, settings, files)
    },
  }
}
