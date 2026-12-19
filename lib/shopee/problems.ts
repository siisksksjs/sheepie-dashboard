import { ShopeeApiError } from "./client"

export type OfferKind = "offer" | "voucher" | "bundle" | "flash sale" | "auto boost"

/** A problem found here, in words meant for the screen. */
export class OfferProblem extends Error {}

/** Shopee's side broke, so what it did is anyone's guess. */
const FAULTS = /^(http_|error_(server|network|inner|unknown|data))/

/** Shopee looked at the request and said no, so it did nothing. */
export function isRefusal(error: unknown): error is ShopeeApiError {
  return error instanceof ShopeeApiError && !FAULTS.test(error.code)
}

/** What went wrong, without addresses or tokens. */
export function explain(error: unknown, what: OfferKind = "offer"): string {
  if (error instanceof OfferProblem) return error.message
  if (!isRefusal(error)) return `The connection to Shopee failed before the ${what} was complete.`
  const at = error.message.indexOf(" - ")
  const said = at < 0 ? "" : error.message.slice(at + 3).replace(/https?:\/\/\S+/g, "[address]").trim()
  return `Shopee said: ${said || error.code}`
}

/** For the server's log. Only codes of our own or Shopee's, because other messages may hold an address. */
export function logProblem(step: string, error: unknown): void {
  if (error instanceof OfferProblem) return
  console.error(`${step}: ${error instanceof ShopeeApiError ? `${error.code} (${explain(error)})` : error instanceof Error ? error.name : "unknown"}`)
}

/** Resolves as soon as one way works. Otherwise it fails with the first problem. */
export async function firstThatWorks(ways: (() => Promise<void>)[]): Promise<void> {
  let problem: unknown
  for (const way of ways) {
    try {
      return await way()
    } catch (error) {
      problem ??= error
    }
  }
  throw problem
}

/** Shopee can accept a request and still refuse an item in it. */
export function refuseFailedItems(list: unknown): void {
  const failed = (Array.isArray(list) ? (list as Record<string, unknown>[]) : []).find((item) => item.fail_error || item.fail_message)
  if (failed) {
    const code = String(failed.fail_error || "item_refused")
    throw new ShopeeApiError(code, `Shopee API item: ${code} - ${String(failed.fail_message || code)}`)
  }
}
