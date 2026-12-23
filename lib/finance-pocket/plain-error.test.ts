import { describe, expect, it } from "vitest"

import { plainError } from "./plain-error"

describe("plainError", () => {
  it.each([
    ["has no usable pockets.restock.percent", "is missing its share of income. Ask finance to check it."],
    ["has no usable pockets.restock.balance", "is missing its balance. Ask finance to check it."],
    ["has no usable cashNow", "is missing its total of all pockets. Ask finance to check it."],
    ["has no usable something.new", "is missing something the plan needs. Ask finance to check it."],
    ["has no usable constructor", "is missing something the plan needs. Ask finance to check it."],
    ["has no expenses for this month and the last", "has no expenses for this month or the last. Ask finance to upload them."],
    ["answered with 404", "was not found. Ask finance to check it."],
    ["answered with 503", "did not answer. Try again in a few minutes."],
    ["did not answer in time", "did not answer in time. Try again in a few minutes."],
    ["could not be read", "could not be read. Try again in a few minutes."],
    ["gave no token", "could not be read. Try again in a few minutes."],
    ["needs a new key", "needs a new key."],
    ["was read, but not everything could be saved. Try again.", "was read, but not everything could be saved. Try again."],
  ])("says of one that %j: %j", (technical, plain) => {
    expect(plainError(`The finance pocket ${technical}`)).toBe(`The finance pocket ${plain}`)
  })

  it("passes on nothing that the reader did not write", () => {
    for (const text of ["connect ECONNREFUSED", "Error: The finance pocket needs a new key", ""]) expect(plainError(text)).toBeNull()
  })
})
