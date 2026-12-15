import { describe, expect, it } from "vitest"

import { compareKeywords, keywordInTitle } from "./keywords"

const keyword = (name: string, searchVolume: number) => ({ keyword: name, searchVolume, suggestedBid: 200, qualityScore: 10 })

describe("keywordInTitle", () => {
  it("needs every word, in any order and case", () => {
    const title = "Sheepie LumiCloud Eye Mask | Penutup Mata Tidur Premium"
    expect(keywordInTitle("penutup mata tidur", title)).toBe(true)
    expect(keywordInTitle("tidur mata", title)).toBe(true)
    expect(keywordInTitle("sleeping mask", title)).toBe(false)
  })

  it("matches whole words only", () => {
    expect(keywordInTitle("mata", "Matahari")).toBe(false)
  })
})

describe("compareKeywords", () => {
  it("sorts by volume and marks new words and changes of 25% or more", () => {
    const result = compareKeywords(
      [keyword("eye mask", 124), keyword("bantal", 75), keyword("masker mata", 900), keyword("same", 125)],
      [keyword("eye mask", 100), keyword("bantal", 100), keyword("same", 100)]
    )
    expect(result.map((k) => [k.keyword, k.isNew, k.change])).toEqual([
      ["masker mata", true, null],
      ["same", false, 0.25],
      ["eye mask", false, null],
      ["bantal", false, -0.25],
    ])
  })

  it("marks nothing new in the first week", () => {
    expect(compareKeywords([keyword("bantal", 75)], null)[0]).toMatchObject({ isNew: false, change: null })
  })
})
