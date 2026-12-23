/** What each part of finance's documents is to the owner. The names are those in `client.ts`. */
const PARTS = new Map([
  ["pockets", "balance"],
  ["pockets.restock", "balance"],
  ["pockets.restock.balance", "balance"],
  ["pockets.restock.percent", "share of income"],
  ["updatedAt", "last change"],
  ["updateTime", "last change"],
  ["payoutsUploadedThrough", "last day of income"],
  ["nextSplitDate", "next payment day"],
  ["restockOnNextSplitSoFar", "next payment"],
  ["cashNow", "total of all pockets"],
  ["expenseMap", "list of restock accounts"],
  ["uploadedAt", "upload day of the expenses"],
  ["dated", "expenses by day"],
])

const ASK = "Ask finance to check it."
const LATER = "Try again in a few minutes."

/** What the owner reads for an error of the finance reader or its sync. Null for any other: its text could quote anything. */
export function plainError(message: string): string | null {
  const start = "The finance pocket "
  if (!message.startsWith(start)) return null
  const what = message.slice(start.length)
  const say = (text: string) => `${start}${text}`

  const [, part] = /^has no usable (.+)$/.exec(what) ?? []
  if (part) return say(PARTS.has(part) ? `is missing its ${PARTS.get(part)}. ${ASK}` : `is missing something the plan needs. ${ASK}`)
  if (what.startsWith("has no expenses")) return say("has no expenses for this month or the last. Ask finance to upload them.")
  if (what === "answered with 404") return say(`was not found. ${ASK}`)
  if (what.startsWith("answered with")) return say(`did not answer. ${LATER}`)
  if (what === "did not answer in time") return say(`did not answer in time. ${LATER}`)
  if (what === "could not be read" || what === "gave no token") return say(`could not be read. ${LATER}`)
  return message.endsWith(".") ? message : `${message}.`
}
