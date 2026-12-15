import type { Keyword } from "@/lib/shopee/insights/client"

const NOTABLE_CHANGE = 0.25

export type KeywordChange = Keyword & {
  isNew: boolean
  /** Change in monthly searches since last week, only when it is 25% or more. */
  change: number | null
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Whether every word of the search appears in the listing title. */
export function keywordInTitle(keyword: string, title: string): boolean {
  const titleWords = new Set(words(title))
  const wanted = words(keyword)
  return wanted.length > 0 && wanted.every((word) => titleWords.has(word))
}

export function compareKeywords(current: Keyword[], previous: Keyword[] | null): KeywordChange[] {
  const before = new Map((previous ?? []).map((keyword) => [keyword.keyword, keyword.searchVolume]))
  return current
    .map((keyword) => {
      const old = before.get(keyword.keyword)
      const change = old ? keyword.searchVolume / old - 1 : null
      return {
        ...keyword,
        isNew: previous !== null && old === undefined,
        change: change !== null && Math.abs(change) >= NOTABLE_CHANGE ? change : null,
      }
    })
    .sort((a, b) => b.searchVolume - a.searchVolume)
}
