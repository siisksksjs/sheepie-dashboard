const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Shopee refuses a start that has passed, so this leaves time to read the review and send it. */
const SOONEST_START_MS = 10 * 60_000

/** The start of an offer that Shopee lets begin at once. Null is right after the approval. */
export function quickStart(startAt: string | null, now: Date): Date {
  return startAt === null ? new Date(now.getTime() + SOONEST_START_MS) : new Date(startAt)
}

/** What is wrong with the dates, or null. `tooLong` is said when it lasts more than `maxDays`. */
export function checkQuickDates(
  { startAt, endAt }: { startAt: string | null; endAt: string },
  now: Date,
  { maxDays, tooLong }: { maxDays: number; tooLong: string }
): string | null {
  if (startAt === "" || endAt === "") return "Pick the dates."
  const start = quickStart(startAt, now).getTime()
  const end = Date.parse(endAt)
  if (start <= now.getTime()) return "The start has already passed."
  if (end < start + HOUR) return "The end must be at least 1 hour after the start."
  return end > start + maxDays * DAY ? tooLong : null
}
