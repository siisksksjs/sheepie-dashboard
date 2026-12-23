import { describe, expect, it } from "vitest"

import { freightCost, type FreightProduct, type PackedBox } from "./freight"
import { hasBoxErrors, needsCategory, readPackedBoxes, startingLines, type BoxLineInput } from "./packed-boxes"
import { billGap } from "./plan-money"

const product = (sku: string, name: string, category: string | null, values: Partial<FreightProduct> = {}): FreightProduct => ({
  sku, name, category, box: null, boxVaries: false, shipsInside: false, ...values,
})
const PRODUCTS = [
  product("Cervi-001", "CerviCloud Pillow", "Umum", { box: { pieces: 10, lengthCm: 50, widthCm: 40, heightCm: 40 } }),
  product("Calmi-001", "Calmi White", "Umum", { box: { pieces: 600, lengthCm: 45, widthCm: 35, heightCm: 35 }, boxVaries: true }),
  product("Calmi-002", "Calmi Blue", "Umum", { box: { pieces: 600, lengthCm: 45, widthCm: 35, heightCm: 35 }, boxVaries: true }),
  product("Lumi-001", "Lumi Blue", "Semi Garment", { box: { pieces: 80, lengthCm: 55, widthCm: 35, heightCm: 25 } }),
  product("Cervi-002", "CerviCloud Case", null, { shipsInside: true }),
  product("New-1", "New One", null),
]
const items = (...list: [string, number][]) => list.map(([sku, quantity]) => ({ sku, quantity }))
const line = (skus: string[], boxes: number | string = 1, size: (number | string)[] = [40, 30, 20]): BoxLineInput => ({
  skus, boxes, lengthCm: size[0], widthCm: size[1], heightCm: size[2],
})
const blank = (...skus: string[]) => line(skus, "", ["", "", ""])
const read = (lines: BoxLineInput[], what: ReturnType<typeof items>, categories = {}) => readPackedBoxes(lines, categories, what, PRODUCTS, ["Umum", "Semi Garment"])

describe("startingLines", () => {
  const start = (what: ReturnType<typeof items>, typed: Parameters<typeof startingLines>[2] = null) => startingLines(what, PRODUCTS, typed)

  it("fills in a fixed box, whole boxes, for all lines of a product together", () => {
    expect(start(items(["Cervi-001", 42], ["Cervi-001", 42]))).toEqual([line(["Cervi-001"], 9, [50, 40, 40])])
  })

  it("puts products whose box varies in one line, so that nobody has to split a box or type 0", () => {
    expect(start(items(["Calmi-001", 300], ["Calmi-002", 300], ["Cervi-001", 80]))).toEqual([
      line(["Cervi-001"], 8, [50, 40, 40]), blank("Calmi-001", "Calmi-002"),
    ])
  })

  it("leaves pillow cases inside the other boxes, unless they travel alone", () => {
    expect(start(items(["Cervi-001", 10], ["Cervi-002", 20]))).toEqual([line(["Cervi-001"], 1, [50, 40, 40])])
    expect(start(items(["Cervi-002", 20]))).toEqual([blank("Cervi-002")])
  })

  it("does not put a product without a category in with another", () => {
    expect(start(items(["Calmi-001", 1], ["New-1", 1]))).toEqual([blank("Calmi-001"), blank("New-1")])
  })

  it("starts from the boxes typed before, but not from cleared ones", () => {
    const typed = [{ skus: ["Calmi-001"], boxes: 2, lengthCm: 40, widthCm: 30.5, heightCm: 20 }]
    expect(start(items(["Calmi-001", 300]), typed)).toEqual([line(["Calmi-001"], 2, [40, 30.5, 20])])
    expect(start(items(["Calmi-001", 300]), [])).toEqual([blank("Calmi-001")])
  })

  it("gives stored boxes back as they were, and a bill close to their freight is no difference", () => {
    const what = items(["Lumi-001", 120], ["Lumi-002", 120])
    const two = [PRODUCTS[3], { ...PRODUCTS[3], sku: "Lumi-002", name: "Lumi Apricot" }]
    const stored: PackedBox[] = [
      { skus: ["Lumi-002"], boxes: 1, lengthCm: 50, widthCm: 50, heightCm: 40 }, { skus: ["Lumi-001"], boxes: 1, lengthCm: 60, widthCm: 50, heightCm: 20 },
    ]
    expect(readPackedBoxes(startingLines(what, two, stored), {}, what, two, []).boxes).toEqual(stored)
    // 0.1 and 0.06 m³. The usual four boxes would give 866,250.
    const { amount } = freightCost(what, "Antara", two, [{ forwarder: "Antara", category: "Semi Garment", ratePerM3: 4_500_000 }], stored)
    expect(amount).toBe(720_000)
    expect(billGap(715_000, amount)).toBeNull()
  })
})

it("knows whether the form shows an error, also one of a single field", () => {
  expect(hasBoxErrors({ lines: [], form: null })).toBe(false)
  expect(hasBoxErrors({ lines: [{}, { category: undefined }], form: null })).toBe(false)
  expect(hasBoxErrors({ lines: [], form: "Say which boxes hold Calmi Blue." })).toBe(true)
  expect(hasBoxErrors({ lines: [{}, { boxes: "Enter a whole number of boxes, 1 or more." }], form: null })).toBe(true)
})

describe("needsCategory", () => {
  const names = (...skus: string[]) => needsCategory(skus, PRODUCTS).map(({ sku }) => sku)
  it("asks only when nothing else says how to price the box", () => {
    expect(names("Cervi-002")).toEqual(["Cervi-002"])
    expect(names("Cervi-001", "Cervi-002")).toEqual([])
    expect(names("New-1", "Cervi-002", "Cervi-001")).toEqual(["New-1"])
  })
})

describe("readPackedBoxes", () => {
  const calmi = items(["Calmi-001", 75], ["Calmi-002", 75])

  it("takes one box with two colours", () => {
    expect(read([line(["Calmi-001", "Calmi-002"], "1", ["40", "30,5", "20.0"])], calmi)).toEqual({
      boxes: [{ skus: ["Calmi-001", "Calmi-002"], boxes: 1, lengthCm: 40, widthCm: 30.5, heightCm: 20 }], categories: [],
    })
  })

  it("asks for the product that is in no box, rather than estimate it on top", () => {
    expect(read([line(["Calmi-001"])], calmi)).toEqual({ errors: { lines: [{}], form: "Say which boxes hold Calmi Blue." } })
    // Pillow cases ship inside the rest.
    expect(read([line(["Cervi-001"])], items(["Cervi-001", 10], ["Cervi-002", 5]))).toHaveProperty("boxes")
    expect(read([], items(["Cervi-002", 5]))).toMatchObject({ errors: { form: "Say which boxes hold CerviCloud Case." } })
  })

  it("puts each error at its own field", () => {
    const result = read([line(["Calmi-001", "Calmi-002"]), line([], 0, ["", "600", "28.55"])], calmi)
    expect(result.errors?.lines).toEqual([{}, {
      skus: "Tick what is in these boxes.", boxes: "Enter a whole number of boxes, 1 or more.",
      lengthCm: "Enter centimetres, up to 500 and with one decimal at most.", widthCm: "Enter centimetres, up to 500 and with one decimal at most.", heightCm: "Enter centimetres, up to 500 and with one decimal at most.",
    }])
  })

  it.each([0, -1, "", "1.5", "two", 1.5, null, 100_001])("refuses %j boxes", (boxes) => {
    expect(read([line(["Calmi-001", "Calmi-002"], boxes as string)], calmi).errors?.lines[0]).toHaveProperty("boxes")
  })

  it("asks for the category that is missing, and takes the one chosen", () => {
    const cases = items(["Cervi-002", 20])
    expect(read([line(["Cervi-002"])], cases).errors?.lines).toEqual([{ category: "Choose a freight category for CerviCloud Case." }])
    expect(read([line(["Cervi-002"])], cases, { "Cervi-002": " Umum " })).toMatchObject({ categories: [{ sku: "Cervi-002", category: "Umum" }] })
    // Not needed beside the pillows, so it is not changed either.
    expect(read([line(["Cervi-001", "Cervi-002"])], items(["Cervi-001", 10], ["Cervi-002", 20]), { "Cervi-002": "Umum" })).toMatchObject({ categories: [] })
  })

  it("knows a category whatever its capitals", () => {
    const mixed = items(["Cervi-001", 10], ["New-1", 100])
    expect(read([line(["Cervi-001", "New-1"])], mixed, { "New-1": "umum" })).toMatchObject({ categories: [{ sku: "New-1", category: "Umum" }] })
    // A new one typed twice is one category too.
    const two = [product("A", "A", null), product("B", "B", null)]
    expect(readPackedBoxes([line(["A", "B"])], { A: "Kain", B: "kain" }, items(["A", 1], ["B", 1]), two, [])).toMatchObject({
      categories: [{ sku: "A", category: "Kain" }, { sku: "B", category: "Kain" }],
    })
  })

  it("does not change a category a product has", () => {
    expect(read([line(["Calmi-001", "Calmi-002"])], calmi, { "Calmi-001": "Semi Garment" })).toMatchObject({ categories: [] })
  })

  it("refuses one box with two prices", () => {
    const list = items(["Cervi-001", 10], ["Lumi-001", 80])
    expect(read([line(["Cervi-001", "Lumi-001"])], list).errors?.lines).toEqual([
      { skus: "CerviCloud Pillow and Lumi Blue have different prices per m³. Give each its own boxes." },
    ])
    const fresh = items(["Cervi-001", 10], ["New-1", 100])
    expect(read([line(["Cervi-001", "New-1"])], fresh, { "New-1": "Semi Garment" }).errors?.lines[0]).toHaveProperty("skus")
  })

  it("refuses a product that is not in the shipment, and what is not a form", () => {
    expect(read([line(["Calmi-001", "Calmi-002", "Lumi-001"])], calmi)).toHaveProperty("errors")
    expect(readPackedBoxes("boxes", null, calmi, PRODUCTS, [])).toHaveProperty("errors")
    expect(readPackedBoxes([null, 5], 7, calmi, PRODUCTS, [])).toHaveProperty("errors")
  })
})
