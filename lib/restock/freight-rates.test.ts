import { describe, expect, it } from "vitest"

import type { FreightRate } from "./freight"
import { cellKey, parseRates, rateTable, ratesProblem, readRateDraft, sameName, type RateDraft } from "./freight-rates"

const rate = (forwarder: string, category: string, ratePerM3: number): FreightRate => ({ forwarder, category, ratePerM3 })
const RATES = [
  rate("Antara", "Umum", 3_500_000), rate("Antara", "Semi Garment", 4_500_000),
  rate("Natindo", "Umum", 4_000_000), rate("Aci 1", "Umum", 6_000_000),
]

describe("rateTable", () => {
  it("lists the usual forwarder first and leaves an unknown price empty, never 0", () => {
    const table = rateTable(RATES, ["Umum", null, "Umum"], "Antara")
    expect(table).toEqual({
      forwarders: ["Antara", "Aci 1", "Natindo"], categories: ["Semi Garment", "Umum"],
      prices: { [cellKey("Antara", "Umum")]: 3_500_000, [cellKey("Antara", "Semi Garment")]: 4_500_000, [cellKey("Natindo", "Umum")]: 4_000_000, [cellKey("Aci 1", "Umum")]: 6_000_000 },
    })
    expect(table.prices[cellKey("Natindo", "Semi Garment")]).toBeUndefined()
  })

  it("keeps a category that products need after its last price is removed", () => {
    expect(rateTable([], ["Umum"], "Antara")).toEqual({ forwarders: ["Antara"], categories: ["Umum"], prices: {} })
  })
})

describe("readRateDraft", () => {
  const read = (draft: Partial<RateDraft>, usual = "Antara", rates = RATES) =>
    readRateDraft({ forwarders: [], categories: [], cells: {}, ...draft }, rates, ["Umum", "Semi Garment"], usual)

  it("sends only what changed", () => {
    expect(read({ cells: {
      [cellKey("Antara", "Umum")]: "3.500.000", [cellKey("Natindo", "Umum")]: "Rp 5.100.000",
      [cellKey("Natindo", "Semi Garment")]: " ", [cellKey("Aci 1", "Umum")]: "",
    } })).toEqual({ changes: [
      { forwarder: "Aci 1", category: "Umum", ratePerM3: null }, { forwarder: "Natindo", category: "Umum", ratePerM3: 5_100_000 },
    ] })
  })

  it.each(["0", "-5", "3.75", "cheap", "10000000000"])("refuses %j at its own cell", (price) => {
    expect(read({ cells: { [cellKey("Natindo", "Umum")]: price } })).toEqual({
      errors: { [cellKey("Natindo", "Umum")]: "Whole rupiah above 0, or empty." },
    })
  })

  it("keeps at least one price for the usual forwarder", () => {
    const cells = { [cellKey("Antara", "Umum")]: "", [cellKey("Antara", "Semi Garment")]: "" }
    expect(read({ cells }).errors).toEqual({
      [cellKey("Antara", "Umum")]: "Antara is your usual forwarder and needs at least one price.",
    })
    expect(read({ cells }, "Natindo").changes).toHaveLength(2)
    expect(read({ cells: { [cellKey("Antara", "Umum")]: "" } }).changes).toHaveLength(1)
  })

  it("adds a forwarder and a category", () => {
    expect(read({
      forwarders: [{ key: "+f1", name: " New  Line " }], categories: [{ key: "+c1", name: "Liquid" }],
      cells: { [cellKey("+f1", "Umum")]: "4000000", [cellKey("Antara", "+c1")]: "9000000" },
    })).toEqual({ changes: [
      { forwarder: "Antara", category: "Liquid", ratePerM3: 9_000_000 }, { forwarder: "New Line", category: "Umum", ratePerM3: 4_000_000 },
    ] })
  })

  it("asks for a name and a price of what is added, and takes no name twice", () => {
    const added = (name: string, price = "") =>
      read({ forwarders: [{ key: "+f1", name }], cells: { [cellKey("+f1", "Umum")]: price } })
    expect(added("", "4000000").errors).toEqual({ "+f1": "Enter a name." })
    expect(added("New").errors).toEqual({ "+f1": "Enter at least one price for New." })
    expect(added("antara", "4000000").errors).toEqual({ "+f1": "Antara is already in the table." })
    expect(added("x".repeat(61), "4000000").errors).toEqual({ "+f1": "Use 60 characters or fewer." })
    // Added and then left alone.
    expect(added("")).toEqual({ changes: [] })
    const twice = read({ forwarders: [{ key: "+f1", name: "New" }, { key: "+f2", name: "new" }], cells: { [cellKey("+f1", "Umum")]: "4000000", [cellKey("+f2", "Umum")]: "4000000" } })
    expect(twice.errors).toEqual({ "+f2": "New is already in the table." })
  })
})

describe("saving again after a save that stopped halfway", () => {
  const draft: RateDraft = {
    forwarders: [{ key: "+f1", name: "mte" }], categories: [{ key: "+c1", name: "Liquid" }],
    cells: {
      [cellKey("+f1", "Umum")]: "5.100.000", [cellKey("+f1", "+c1")]: "9.000.000", [cellKey("+f1", "Semi Garment")]: "",
      [cellKey("Natindo", "+c1")]: "8.000.000", [cellKey("Natindo", "Umum")]: "5.200.000",
    },
  }
  const read = (saved: FreightRate[], values: Partial<RateDraft> = {}) => readRateDraft({ ...draft, ...values }, [...RATES, ...saved], [], "Antara")
  const saved = [rate("MTE", "Umum", 5_100_000), rate("MTE", "Liquid", 9_000_000), rate("Natindo", "Liquid", 8_000_000)]
  const natindo = { forwarder: "Natindo", category: "Umum", ratePerM3: 5_200_000 }

  it("sends only what is still missing, in the spelling of the table", () => {
    expect(read(saved)).toEqual({ changes: [natindo] })
    expect(read(saved.slice(0, 1)).changes).toEqual(expect.arrayContaining([
      natindo, { forwarder: "MTE", category: "Liquid", ratePerM3: 9_000_000 }, { forwarder: "Natindo", category: "Liquid", ratePerM3: 8_000_000 },
    ]))
    expect(read(saved.slice(0, 1)).changes).toHaveLength(3)
  })

  it("has nothing left to send when only the estimates were not updated", () => {
    const all = [...RATES.filter((other) => other.forwarder !== "Natindo"), rate("Natindo", "Umum", 5_200_000), ...saved]
    expect(readRateDraft(draft, all, [], "Antara")).toEqual({ changes: [] })
  })

  it("still refuses a name whose price is another one in the table, at that name", () => {
    expect(read([rate("MTE", "Umum", 4_000_000)]).errors).toEqual({ "+f1": "MTE is already in the table." })
    expect(read([rate("Natindo", "Liquid", 4_000_000)]).errors).toEqual({ "+c1": "Liquid is already in the table." })
  })

  it("does not take two prices for one cell", () => {
    const cells = { ...draft.cells, [cellKey("MTE", "Semi Garment")]: "7.000.000", [cellKey("+f1", "Semi Garment")]: "6.000.000" }
    expect(read(saved, { cells }).errors).toEqual({ "+f1": "MTE is already in the table." })
    const once = read(saved, { cells: { ...cells, [cellKey("+f1", "Semi Garment")]: "7.000.000" } })
    expect(once.changes).toHaveLength(2)
  })

  it("asks to confirm a very low price it fills in", () => {
    const cells = { [cellKey("+f1", "Umum")]: "3.500" }
    const mte = [rate("MTE", "Semi Garment", 4_500_000)]
    expect(read(mte, { categories: [], cells }).low).toEqual([{ key: cellKey("+f1", "Umum"), forwarder: "MTE", category: "Umum", ratePerM3: 3_500 }])
  })
})

describe("a very low price", () => {
  const natindo = cellKey("Natindo", "Umum")
  const read = (price: string, confirmed?: Record<string, number>) => {
    const result = readRateDraft({ forwarders: [], categories: [], cells: { [natindo]: price }, confirmed }, RATES, [], "Antara")
    return { ...result, errors: result.errors && Object.fromEntries(Object.entries(result.errors).map(([key, text]) => [key, text.replaceAll("\u00a0", " ")])) }
  }

  it("is read back and has to be confirmed as it was read", () => {
    const asked = {
      errors: { [natindo]: "Rp 3.500 is very low. Confirm it below." }, low: [{ key: natindo, forwarder: "Natindo", category: "Umum", ratePerM3: 3_500 }],
    }
    expect(read("3.500")).toEqual(asked)
    expect(read("3.500", { [natindo]: 350 })).toEqual(asked)
    expect(read("3.500", { [natindo]: 3_500 }).changes).toEqual([{ forwarder: "Natindo", category: "Umum", ratePerM3: 3_500, confirmed: true }])
    expect(read("99.999").low).toHaveLength(1)
    expect(read("100.000").changes).toHaveLength(1)
  })

  it("is refused by the server unless it was confirmed", () => {
    const change = { forwarder: "Antara", category: "Umum", price: "3500" }
    expect(parseRates([change]).error?.replaceAll("\u00a0", " ")).toBe(
      "Antara for Umum reads as Rp 3.500 per m³, which is very low. Confirm it, or type the full price.",
    )
    expect(parseRates([{ ...change, confirmed: "yes" }])).toHaveProperty("error")
    expect(parseRates([{ ...change, confirmed: true }])).toEqual({ value: [{ forwarder: "Antara", category: "Umum", ratePerM3: 3_500 }] })
  })
})

describe("what the server takes", () => {
  const change = { forwarder: " Natindo ", category: "Umum", price: "5100000" }

  it("reads an empty price as none", () => {
    expect(parseRates([change, { ...change, category: "Liquid", price: "" }, { ...change, forwarder: "MTE", price: null }])).toEqual({ value: [
      { forwarder: "Natindo", category: "Umum", ratePerM3: 5_100_000 }, { forwarder: "Natindo", category: "Liquid", ratePerM3: null },
      { forwarder: "MTE", category: "Umum", ratePerM3: null },
    ] })
    expect(parseRates([])).toEqual({ value: [] })
  })

  it.each([
    [null], ["x"], [[null]], [[{ ...change, price: 0 }]], [[{ ...change, price: undefined }]], [[{ ...change, price: 1.5 }]], [[{ ...change, forwarder: " " }]],
    [[{ ...change, category: 5 }]], [[change, change]],
  ])("refuses %j", (input) => {
    expect(parseRates(input)).toMatchObject({ error: expect.any(String) })
  })

  it("holds to the same two rules", () => {
    const remove = (category: string) => ({ forwarder: "Antara", category, ratePerM3: null })
    expect(ratesProblem([remove("Umum"), remove("Semi Garment")], RATES, [], "Antara")).toMatch(/needs at least one price/)
    expect(ratesProblem([remove("Umum")], RATES, [], "Antara")).toBeNull()
    expect(ratesProblem([{ forwarder: "ANTARA", category: "Umum", ratePerM3: 1 }], RATES, [], "Antara")).toBe("Antara is already in the table.")
    expect(ratesProblem([{ forwarder: "MTE", category: "liquid", ratePerM3: 1 }], RATES, ["Liquid"], "Antara")).toBe("Liquid is already in the table.")
  })

  it("does not let the usual forwarder go without a price it never had", () => {
    expect(ratesProblem([], [], [], "Antara")).toBeNull()
  })
})

it("finds a name whatever its capitals", () => {
  expect(sameName(" umum", ["Umum"])).toBe("Umum")
  expect(sameName("Liquid ", ["Umum"])).toBe("Liquid")
})
