import { createVerify, generateKeyPairSync } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createFinancePocketClient } from "./client"
import { plainError } from "./plain-error"

/** Made for this run only. */
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
})
const EMAIL = "reader@example.iam.gserviceaccount.com"
const TOKEN = "ya29.secret-token"
const TODAY = "2026-12-23"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const DOCUMENTS = "https://firestore.googleapis.com/v1/projects/sheepie-finance/databases/(default)/documents/"

/** Sent as it is, for a type the plain values below cannot give. */
class Raw { constructor(readonly value: unknown) {} }
const integer = (value: number) => new Raw({ integerValue: String(value) })
const timestamp = (value: string) => new Raw({ timestampValue: value })

/** A plain value the way Firestore sends it. */
function encode(value: unknown): unknown {
  if (value instanceof Raw) return value.value
  if (value === null) return { nullValue: null }
  if (typeof value === "string") return { stringValue: value }
  if (typeof value === "number") return { doubleValue: value }
  if (typeof value === "boolean") return { booleanValue: value }
  const entries = Object.entries(value as object)
  // Firestore leaves `fields` out of an empty map.
  return { mapValue: entries.length === 0 ? {} : { fields: Object.fromEntries(entries.map(([key, item]) => [key, encode(item)])) } }
}

type Doc = Record<string, unknown>
let docs: Record<string, Doc>
/** When Firestore says each document was last written. */
let updateTimes: Record<string, unknown>
let answers: Record<string, () => Response | Promise<Response>>
let calls: { url: string; init: RequestInit }[]

const fetcher = (async (url: string, init: RequestInit) => {
  calls.push({ url, init })
  const path = url.replace(DOCUMENTS, "")
  if (answers[path]) return answers[path]()
  if (url === TOKEN_URL) return Response.json({ access_token: TOKEN, expires_in: 3599, token_type: "Bearer" })
  if (!docs[path]) return Response.json({ error: { code: 404 } }, { status: 404 })
  return Response.json({ name: path, updateTime: updateTimes[path] ?? "2026-12-01T00:00:00Z", ...(encode(docs[path]) as { mapValue: object }).mapValue })
}) as unknown as typeof fetch

const env = (values: Record<string, string | undefined> = {}) =>
  ({ FINANCE_POCKET_CLIENT_EMAIL: EMAIL, FINANCE_POCKET_PRIVATE_KEY: privateKey, ...values }) as unknown as NodeJS.ProcessEnv
const read = (today = TODAY, values = {}) => createFinancePocketClient(env(values), fetcher).read(today)
const problem = async (promise: Promise<unknown>): Promise<Error> =>
  promise.then(() => { throw new Error("It did not fail") }, (error) => error)

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00Z"), toFake: ["Date"] })
  calls = []
  answers = {}
  updateTimes = {}
  docs = {
    "pockets/current": {
      updatedAt: "2026-12-23T02:15:30.120Z",
      payoutsUploadedThrough: "2026-12-21",
      nextSplitDate: "2027-01-01",
      cashNow: integer(30_000_000),
      restockOnNextSplitSoFar: 9_999_999.6,
      pockets: { restock: { balance: -8_400_000.4, percent: integer(40) }, marketing: { balance: 5, percent: 20 } },
    },
    "settings/main": {
      expenseMap: { "Sheepie - Inventory": "restock", "Shipping Cost": "restock", "Meta Ads": "marketing" },
    },
    "months/2026-12": {
      month: "2026-12",
      uploadedAt: "2026-12-23T02:15:00.000Z",
      dated: {
        "Sheepie - Inventory": { "2026-12-21": integer(20_000_000), "2026-12-04": 1_200_000.6 },
        "Shipping Cost": { "2026-12-23": integer(50_000) },
        "Meta Ads": { "2026-12-23": integer(900_000) },
        "Never sorted": { "2026-12-23": integer(1) },
      },
    },
    "months/2026-11": { month: "2026-11", uploadedAt: "2026-12-02T03:00:00.000Z", dated: { "Sheepie - Inventory": { "2026-11-05": integer(7) } } },
  }
})
afterEach(() => vi.useRealTimers())

const pocketDoc = () => docs["pockets/current"]
const restock = () => (pocketDoc().pockets as { restock: Doc }).restock
const december = () => docs["months/2026-12"]

describe("a good reading", () => {
  it("gives whole rupiah, the dates and one row per day and Restock account", async () => {
    expect(await read()).toEqual({
      balance: -8_400_000,
      sharePercent: 40,
      updatedAt: "2026-12-23T02:15:30.120Z",
      incomeThrough: "2026-12-21",
      expensesThrough: "2026-12-23",
      nextSplitOn: "2027-01-01",
      nextSplitAmount: 10_000_000,
      cashNow: 30_000_000,
      expenses: [
        { ref: "2026-12-21|Sheepie - Inventory", date: "2026-12-21", total: 20_000_000 },
        { ref: "2026-12-04|Sheepie - Inventory", date: "2026-12-04", total: 1_200_001 },
        { ref: "2026-12-23|Shipping Cost", date: "2026-12-23", total: 50_000 },
        { ref: "2026-11-05|Sheepie - Inventory", date: "2026-11-05", total: 7 },
      ],
      isBeforeUpload: false,
      isBeforeSettings: false,
      covered: [{ from: "2026-12-01", to: "2026-12-23" }, { from: "2026-11-01", to: "2026-11-30" }],
    })
  })

  it("says when finance's settings changed after the balance was written", async () => {
    const at = async (time: string) => {
      updateTimes["settings/main"] = time
      return (await read()).isBeforeSettings
    }
    expect(await at("2026-12-23T02:15:30.120Z")).toBe(false)
    expect(await at("2026-12-23T02:15:30.121456Z")).toBe(true)
    // Any other document may be newer.
    updateTimes = { "pockets/current": "2026-12-24T00:00:00Z", "months/2026-12": "2026-12-24T00:00:00Z" }
    expect((await read()).isBeforeSettings).toBe(false)
  })

  it("rejects settings without a time", async () => {
    updateTimes["settings/main"] = "yesterday"
    expect((await problem(read())).message).toBe("The finance pocket has no usable updateTime")
  })

  it("makes only the token call and four reads", async () => {
    await read()
    expect(calls.map(({ url, init }) => `${init.method} ${url}`)).toEqual([
      `POST ${TOKEN_URL}`,
      ...["pockets/current", "settings/main", "months/2026-12", "months/2026-11"].map((path) => `GET ${DOCUMENTS}${path}`),
    ])
    for (const { init } of calls.slice(1)) {
      expect(init.headers).toEqual({ authorization: `Bearer ${TOKEN}` })
      expect(init.body).toBeUndefined()
    }
    for (const { init } of calls) expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("signs its request for a token with the key", async () => {
    await read()
    const body = new URLSearchParams(String(calls[0].init.body))
    expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer")
    const [header, claims, signature] = body.get("assertion")!.split(".")
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString())
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" })
    const now = Date.parse("2026-12-23T03:00:00Z") / 1000
    expect(decode(claims)).toEqual({
      iss: EMAIL, scope: "https://www.googleapis.com/auth/datastore", aud: TOKEN_URL, iat: now, exp: now + 3600,
    })
    expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url")).toBe(true)
  })

  it("takes a key whose line breaks are written out", async () => {
    await expect(read(TODAY, { FINANCE_POCKET_PRIVATE_KEY: privateKey.replaceAll("\n", "\\n") })).resolves.toMatchObject({ sharePercent: 40 })
  })

  it("takes Firestore timestamps, and gives a day in Jakarta", async () => {
    Object.assign(pocketDoc(), { updatedAt: timestamp("2026-12-23T02:15:30.120456Z"), nextSplitDate: timestamp("2026-12-31T17:00:00Z") })
    december().uploadedAt = timestamp("2026-12-21T17:00:00Z")
    expect(await read()).toMatchObject({ updatedAt: "2026-12-23T02:15:30.120456Z", nextSplitOn: "2027-01-01", expensesThrough: "2026-12-22" })
  })

  it("takes half percents, a split date that has passed and nothing counted yet", async () => {
    restock().percent = 37.5
    Object.assign(pocketDoc(), { nextSplitDate: "2026-12-01", restockOnNextSplitSoFar: integer(0) })
    expect(await read()).toMatchObject({ sharePercent: 37.5, nextSplitOn: "2026-12-01", nextSplitAmount: 0 })
  })

  it("reads December of the year before in January", async () => {
    docs["months/2027-01"] = { uploadedAt: "2027-01-02T03:00:00Z", dated: {} }
    pocketDoc().updatedAt = "2027-01-02T03:00:05Z"
    expect(await read("2027-01-02")).toMatchObject({ expensesThrough: "2027-01-02", expenses: [{}, {}, {}] })
    expect(calls.slice(3).map(({ url }) => url.replace(DOCUMENTS, ""))).toEqual(["months/2027-01", "months/2026-12"])
  })
})

describe("how far expenses reach", () => {
  it("is the end of last month while this one has no file", async () => {
    delete docs["months/2026-12"]
    expect(await read()).toMatchObject({
      expensesThrough: "2026-11-30", expenses: [{ ref: "2026-11-05|Sheepie - Inventory" }], covered: [{ from: "2026-11-01", to: "2026-11-30" }],
    })
  })

  it("is this month's file when the last has none", async () => {
    delete docs["months/2026-11"]
    expect(await read()).toMatchObject({ expensesThrough: "2026-12-23" })
  })

  it("is the Jakarta day of the upload", async () => {
    december().uploadedAt = "2026-12-20T17:30:00Z"
    expect(await read()).toMatchObject({ expensesThrough: "2026-12-21" })
  })

  it("is not known without any file", async () => {
    delete docs["months/2026-12"]
    delete docs["months/2026-11"]
    expect((await problem(read())).message).toBe("The finance pocket has no expenses for this month and the last")
  })

  it("leaves out a file newer than the pocket: the balance does not contain it yet", async () => {
    pocketDoc().updatedAt = "2026-12-22T03:00:00Z"
    expect(await read()).toMatchObject({
      expensesThrough: "2026-11-30", isBeforeUpload: true,
      expenses: [{ ref: "2026-11-05|Sheepie - Inventory" }], covered: [{ from: "2026-11-01", to: "2026-11-30" }],
    })
  })

  it("is not known when every file is newer: never the pocket's own day", async () => {
    pocketDoc().updatedAt = "2026-12-01T03:00:00Z"
    expect(await read()).toMatchObject({ expensesThrough: null, isBeforeUpload: true, expenses: [], covered: [] })
  })

  it("counts a file of the same moment as contained", async () => {
    pocketDoc().updatedAt = december().uploadedAt
    expect((await read()).expenses).toHaveLength(4)
  })

  it("matches with no day the file does not cover", async () => {
    december().dated = { "Shipping Cost": { "2026-12-24": integer(1), "2026-11-30": integer(2), "2026-12-22": integer(3) } }
    expect((await read()).expenses.map(({ total }) => total)).toEqual([3, 7])
  })
})

describe("a reading that cannot be trusted", () => {
  const bad: [string, () => void, string][] = [
    ["no balance", () => { delete restock().balance }, "pockets.restock.balance"],
    ["a balance as text", () => { restock().balance = "12" }, "pockets.restock.balance"],
    ["an empty balance", () => { restock().balance = null }, "pockets.restock.balance"],
    ["a balance that is no number", () => { restock().balance = new Raw({ doubleValue: "NaN" }) }, "pockets.restock.balance"],
    ["an endless balance", () => { restock().balance = new Raw({ doubleValue: "Infinity" }) }, "pockets.restock.balance"],
    ["a balance too large to be exact", () => { restock().balance = 1e17 }, "pockets.restock.balance"],
    ["an integer that is none", () => { restock().balance = new Raw({ integerValue: "" }) }, "pockets.restock.balance"],
    ["no Restock pocket", () => { pocketDoc().pockets = {} }, "pockets.restock"],
    ["no percent", () => { delete restock().percent }, "pockets.restock.percent"],
    ["0 percent", () => { restock().percent = integer(0) }, "pockets.restock.percent"],
    ["over 100 percent", () => { restock().percent = 100.5 }, "pockets.restock.percent"],
    ["no cash", () => { delete pocketDoc().cashNow }, "cashNow"],
    ["no next amount", () => { delete pocketDoc().restockOnNextSplitSoFar }, "restockOnNextSplitSoFar"],
    ["no split date", () => { delete pocketDoc().nextSplitDate }, "nextSplitDate"],
    ["a split date that does not exist", () => { pocketDoc().nextSplitDate = "2026-02-30" }, "nextSplitDate"],
    ["an income date in another form", () => { pocketDoc().payoutsUploadedThrough = "21/12/2026" }, "payoutsUploadedThrough"],
    ["a number for a date", () => { pocketDoc().payoutsUploadedThrough = integer(20261221) }, "payoutsUploadedThrough"],
    ["no update time", () => { delete pocketDoc().updatedAt }, "updatedAt"],
    ["an update time without a zone", () => { pocketDoc().updatedAt = "2026-12-23T02:15:30" }, "updatedAt"],
    ["an update day that does not exist", () => { pocketDoc().updatedAt = "2026-02-30T02:15:30Z" }, "updatedAt"],
    ["no list of accounts", () => { docs["settings/main"] = {} }, "expenseMap"],
    ["an account with a number for a group", () => { docs["settings/main"] = { expenseMap: { "Shipping Cost": 1 } } }, "expenseMap"],
    ["no upload time", () => { delete december().uploadedAt }, "uploadedAt"],
    ["no expenses in a file", () => { delete december().dated }, "dated"],
    ["an account without days", () => { december().dated = { "Shipping Cost": 5 } }, "dated"],
    ["an expense as text", () => { december().dated = { "Shipping Cost": { "2026-12-22": "5" } } }, "dated"],
    ["an expense on a day that does not exist", () => { december().dated = { "Shipping Cost": { "2026-12-32": 5 } } }, "dated"],
  ]
  it.each(bad)("rejects %s", async (_, change, field) => {
    change()
    const { message } = await problem(read())
    expect(message).toContain(`no usable ${field}`)
    // What the owner reads names it in words.
    expect(plainError(message)).toMatch(/^The finance pocket is missing its [a-z ]+\. Ask finance to check it\.$/)
    expect(plainError(message)).not.toContain(field)
  })

  it.each(["pockets/current", "settings/main"])("needs %s", async (path) => {
    delete docs[path]
    expect((await problem(read())).message).toBe("The finance pocket answered with 404")
  })

  it.each(["pockets/current", "settings/main", "months/2026-12", "months/2026-11"])("rejects a failed read of %s, once", async (path) => {
    for (const status of [429, 500]) {
      calls = []
      answers = { [path]: () => new Response("busy", { status }) }
      expect((await problem(read())).message).toBe(`The finance pocket answered with ${status}`)
      expect(calls).toHaveLength(5)
    }
  })
})

describe("a refused key", () => {
  const NEW_KEY = "The finance pocket needs a new key"

  it.each([400, 401, 403])("says so after a token answer of %i, and reads nothing", async (status) => {
    answers = { [TOKEN_URL]: () => Response.json({ error: "invalid_grant" }, { status }) }
    expect((await problem(read())).message).toBe(NEW_KEY)
    expect(calls).toHaveLength(1)
  })

  it.each([401, 403])("says so when a document answers %i", async (status) => {
    answers = { "pockets/current": () => new Response("", { status }) }
    expect((await problem(read())).message).toBe(NEW_KEY)
  })

  it("says so for a key that is none, without any call", async () => {
    expect((await problem(read(TODAY, { FINANCE_POCKET_PRIVATE_KEY: "broken-key" }))).message).toBe(NEW_KEY)
    expect(calls).toHaveLength(0)
  })

  it.each(["FINANCE_POCKET_CLIENT_EMAIL", "FINANCE_POCKET_PRIVATE_KEY"])("names %s when it is not set", (name) => {
    expect(() => createFinancePocketClient(env({ [name]: "" }), fetcher)).toThrow(`${name} is not set`)
  })
})

describe("errors", () => {
  const timeout = () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"))

  it("says when finance took too long", async () => {
    for (const path of [TOKEN_URL, "months/2026-12"]) {
      answers = { [path]: timeout }
      expect((await problem(read())).message).toBe("The finance pocket did not answer in time")
    }
  })

  it("never show the key, the token, the signed request or the token answer", async () => {
    const leaky = () => {
      const sent = calls.map(({ init }) => `${init.body ?? ""} ${JSON.stringify(init.headers ?? {})}`).join()
      return Promise.reject(new Error(`failed near ${privateKey} ${TOKEN} ${sent}`))
    }
    const cases: Record<string, () => Response | Promise<Response>>[] = [
      { [TOKEN_URL]: leaky },
      { "pockets/current": leaky },
      { [TOKEN_URL]: () => new Response(`${TOKEN} is not JSON`) },
      { [TOKEN_URL]: () => Response.json({ id_token: TOKEN }) },
      { [TOKEN_URL]: () => Response.json({ access_token: { TOKEN } }) },
      { [TOKEN_URL]: () => Response.json({ error: "bad", error_description: TOKEN }, { status: 400 }) },
      { [TOKEN_URL]: () => new Response(TOKEN, { status: 503 }) },
      { "pockets/current": () => new Response(`${TOKEN} is not JSON`) },
      { "pockets/current": () => Response.json(null) },
    ]
    const keyLine = privateKey.split("\n")[1]
    for (const next of cases) {
      calls = []
      answers = next
      const error = await problem(read())
      const shown = `${error.message} ${error.stack} ${JSON.stringify(error, Object.getOwnPropertyNames(error))}`
      const assertion = new URLSearchParams(String(calls[0].init.body)).get("assertion")!
      for (const secret of [keyLine, TOKEN, assertion]) expect(shown).not.toContain(secret)
      expect(error.cause).toBeUndefined()
      expect(error.message).toMatch(/^The finance pocket /)
    }
  })
})
