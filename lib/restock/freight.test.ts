import { describe, expect, it } from "vitest"

import {
  boxFreight, boxVolumeM3, compareForwarders, freightBox, freightCost, freightPerUnit, missingFreight, type FreightProduct, type FreightRate,
} from "./freight"

const box = (pieces: number, lengthCm: number, widthCm: number, heightCm: number) => ({ pieces, lengthCm, widthCm, heightCm })
const product = (sku: string, name: string, category: string | null, size: FreightProduct["box"], boxVaries = false): FreightProduct => ({
  sku, name, category, box: size, boxVaries, shipsInside: sku === "Cervi-002",
})

const calmi = box(600, 45, 35, 35)
const lumi = box(80, 55, 35, 25)
const PRODUCTS = [
  product("Cervi-001", "CerviCloud Pillow", "Umum", box(10, 50, 40, 40)),
  product("Lumi-001", "Lumi Blue", "Semi Garment", lumi),
  product("Lumi-002", "Lumi Apricot", "Semi Garment", lumi),
  product("Cozy-001", "Cozy", "Umum", box(20, 60, 40, 50)),
  product("Calmi-001", "Calmi White", "Umum", calmi, true),
  product("Calmi-002", "Calmi Blue", "Umum", calmi, true),
  product("Cervi-002", "CerviCloud Case", null, null),
  product("Boxed", "Boxed only", null, box(10, 10, 10, 10)),
  product("Sorted", "Sorted only", "Umum", null),
]
const rate = (forwarder: string, category: string, ratePerM3: number): FreightRate => ({ forwarder, category, ratePerM3 })
const RATES = [
  rate("Antara", "Umum", 3_500_000), rate("Antara", "Semi Garment", 4_500_000),
  rate("Natindo", "Umum", 4_000_000), rate("Natindo", "Semi Garment", 4_500_000),
  rate("Half", "Semi Garment", 1_000_000),
]
const items = (...list: [string, number][]) => list.map(([sku, quantity]) => ({ sku, quantity }))
const antara = (...list: [string, number][]) => freightCost(items(...list), "Antara", PRODUCTS, RATES)

it("measures a box in cubic metres", () => {
  expect(boxVolumeM3({ lengthCm: 50, widthCm: 40, heightCm: 40 })).toBeCloseTo(0.08, 10)
})

describe("freightCost", () => {
  it.each<[string, [string, number][], number]>([
    ["Cervi 90", [["Cervi-001", 90]], 2_520_000],
    ["Cervi 80", [["Cervi-001", 80]], 2_240_000],
    ["Cervi 85, nine boxes", [["Cervi-001", 85]], 2_520_000],
    ["Lumi 240", [["Lumi-001", 240]], 649_688],
    ["Calmi 300 + 300", [["Calmi-001", 300], ["Calmi-002", 300]], 192_938],
    ["Cozy 40", [["Cozy-001", 40]], 840_000],
  ])("of %s", (_, list, amount) => expect(antara(...list)).toEqual({ amount }))

  it("is rounded once, on the total", () => {
    // 2,240,000 + 649,687.5 + 192,937.5
    expect(antara(["Cervi-001", 80], ["Lumi-001", 240], ["Calmi-001", 600])).toEqual({ amount: 3_082_625 })
  })

  it("fills boxes with every line of a product together", () => {
    expect(antara(["Cervi-001", 45], ["Cervi-001", 45])).toEqual({ amount: 2_520_000 })
  })

  it("does not put two products in one fixed box", () => {
    expect(antara(["Lumi-001", 120], ["Lumi-002", 120])).toEqual({ amount: 4 * 216_562.5 })
  })

  describe("with the boxes really packed", () => {
    const packed = (skus: string | string[], boxes: number) => ({ skus: [skus].flat(), boxes, lengthCm: 40, widthCm: 30, heightCm: 20 })

    it("uses them instead of the usual box", () => {
      expect(freightCost(items(["Calmi-001", 150]), "Antara", PRODUCTS, RATES, [packed("Calmi-001", 1)])).toEqual({ amount: 84_000 })
    })

    it("adds up several sizes, and leaves the other products as they were", () => {
      const list = items(["Calmi-001", 300], ["Cervi-001", 80])
      expect(freightCost(list, "Antara", PRODUCTS, RATES, [packed("Calmi-001", 1), packed("Calmi-001", 1)])).toEqual({ amount: 2 * 84_000 + 2_240_000 })
    })

    it("needs no usual box, but still a category", () => {
      expect(freightCost(items(["Sorted", 9]), "Antara", PRODUCTS, RATES, [packed("Sorted", 1)])).toEqual({ amount: 84_000 })
      expect(freightCost(items(["Boxed", 9]), "Antara", PRODUCTS, RATES, [packed("Boxed", 1)])).toEqual({
        amount: null, missing: ["Boxed only has no freight category"],
      })
    })

    it("takes two colours in one box, without either estimated on top", () => {
      const both = items(["Calmi-001", 75], ["Calmi-002", 75])
      expect(freightCost(both, "Antara", PRODUCTS, RATES, [packed(["Calmi-001", "Calmi-002"], 1)])).toEqual({ amount: 84_000 })
      // The other colour is still estimated when no box names it.
      expect(freightCost(items(["Calmi-001", 75], ["Calmi-002", 600]), "Antara", PRODUCTS, RATES, [packed("Calmi-001", 1)])).toEqual({
        amount: 276_938,
      })
    })

    it("does not guess a price for a box whose products have different ones", () => {
      const list = items(["Cervi-001", 10], ["Lumi-001", 80])
      expect(freightCost(list, "Antara", PRODUCTS, RATES, [packed(["Cervi-001", "Lumi-001"], 1)])).toEqual({
        amount: null, missing: ["CerviCloud Pillow and Lumi Blue share a box but have different freight categories"],
      })
      expect(freightCost(items(["Cervi-001", 10], ["Boxed", 1]), "Antara", PRODUCTS, RATES, [packed(["Cervi-001", "Boxed"], 1)])).toEqual({
        amount: null, missing: ["Boxed only has no freight category"],
      })
    })

    it("ignores boxes of a product that is no longer in the shipment", () => {
      expect(freightCost(items(["Cervi-001", 80]), "Antara", PRODUCTS, RATES, [packed("Calmi-001", 5)])).toEqual({ amount: 2_240_000 })
    })
  })

  it("is not known, rather than partly known, when a product lacks something", () => {
    expect(antara(["Cervi-001", 90], ["Boxed", 30])).toEqual({ amount: null, missing: ["Boxed only has no freight category"] })
    expect(antara(["Boxed", 1])).toEqual({ amount: null, missing: ["Boxed only has no freight category"] })
    expect(antara(["Sorted", 1])).toEqual({ amount: null, missing: ["Sorted only has no box size"] })
    expect(antara(["Unknown", 1])).toMatchObject({ amount: null, missing: ["Unknown has no box size", "Unknown has no freight category"] })
  })

  describe("of a product that ships inside other boxes", () => {
    const cases: [string, number] = ["Cervi-002", 20]
    const withBoxes = (list: [string, number][], products = PRODUCTS) =>
      freightCost(items(...list), "Antara", products, RATES, [{ skus: ["Cervi-002"], boxes: 1, lengthCm: 40, widthCm: 30, heightCm: 20 }])

    it("adds nothing beside one that has its own box", () => {
      expect(antara(["Cervi-001", 90], cases)).toEqual({ amount: 2_520_000 })
      expect(antara(cases, ["Cervi-001", 90])).toEqual({ amount: 2_520_000 })
    })

    it("is not known on its own", () => {
      const missing = expect.arrayContaining(["CerviCloud Case has no box size"])
      expect(antara(cases)).toEqual({ amount: null, missing })
      // A line of none carries nothing.
      expect(antara(cases, ["Cervi-001", 0])).toEqual({ amount: null, missing })
    })

    it("does not hide what its companion lacks", () => {
      expect(antara(["Sorted", 1], cases)).toEqual({ amount: null, missing: ["Sorted only has no box size"] })
    })

    it("counts the boxes typed for it, alone or not", () => {
      const products = PRODUCTS.map((p) => (p.sku === "Cervi-002" ? { ...p, category: "Umum" } : p))
      expect(withBoxes([cases], products)).toEqual({ amount: 84_000 })
      expect(withBoxes([["Cervi-001", 90], cases], products)).toEqual({ amount: 2_520_000 + 84_000 })
      // They have to be priced as something.
      expect(withBoxes([["Cervi-001", 90], cases])).toEqual({ amount: null, missing: ["CerviCloud Case has no freight category"] })
    })
  })

  it("prices pillow cases in a pillow box as the pillows, whatever their own category", () => {
    const shared = [{ skus: ["Cervi-001", "Cervi-002"], boxes: 9, lengthCm: 50, widthCm: 40, heightCm: 40 }]
    const list = items(["Cervi-001", 90], ["Cervi-002", 20])
    const garment = PRODUCTS.map((p) => (p.sku === "Cervi-002" ? { ...p, category: "Semi Garment" } : p))
    expect(freightCost(list, "Antara", PRODUCTS, RATES, shared)).toEqual({ amount: 2_520_000 })
    expect(freightCost(list, "Antara", garment, RATES, shared)).toEqual({ amount: 2_520_000 })
  })

  it("names a missing rate once, and never takes it as free", () => {
    const list = items(["Cervi-001", 80], ["Calmi-001", 600], ["Lumi-001", 80])
    expect(freightCost(list, "Half", PRODUCTS, RATES)).toEqual({ amount: null, missing: ["Half has no rate for Umum"] })
    expect(freightCost(items(["Cervi-001", 80]), "Nobody", PRODUCTS, RATES)).toEqual({ amount: null, missing: ["Nobody has no rate for Umum"] })
  })
})

describe("freightBox", () => {
  const of = (sku: string, forwarder = "Antara") => freightBox(PRODUCTS.find((p) => p.sku === sku)!, forwarder, RATES)

  it("gives the freight of one full box, not rounded", () => {
    expect(of("Cozy-001")).toEqual({ cost: expect.closeTo(420_000, 6), pieces: 20, varies: false })
    expect(of("Lumi-001")).toEqual({ cost: expect.closeTo(216_562.5, 6), pieces: 80, varies: false })
    expect(of("Calmi-001")).toMatchObject({ pieces: 600, varies: true })
  })

  it("is null when anything is unknown", () => {
    expect([of("Cervi-002"), of("Boxed"), of("Sorted"), of("Cervi-001", "Half")]).toEqual([null, null, null, null])
  })

  it("charges a part-filled box whole, unless the box varies", () => {
    expect([20, 25, 50].map((quantity) => boxFreight(quantity, of("Cozy-001")!))).toEqual([420_000, 840_000, 1_260_000])
    expect(boxFreight(120, of("Lumi-001")!)).toBe(433_125)
    expect(boxFreight(300, of("Calmi-001")!)).toBe(96_469)
  })
})

describe("freightPerUnit", () => {
  const per = (sku: string, forwarder = "Antara") => freightPerUnit(PRODUCTS.find((p) => p.sku === sku)!, forwarder, RATES)

  it("shares a box over its pieces", () => {
    expect(per("Cervi-001")).toBeCloseTo(28_000, 6)
    expect(per("Lumi-001")).toBeCloseTo(2_707.03125, 6)
    expect(per("Calmi-001")).toBeCloseTo(321.5625, 5)
    expect(per("Cervi-001", "Natindo")).toBeCloseTo(32_000, 6)
  })

  it("is null when anything is unknown", () => {
    expect([per("Cervi-002"), per("Boxed"), per("Sorted"), per("Cervi-001", "Half")]).toEqual([null, null, null, null])
  })
})

it("says what a product's own freight lacks", () => {
  const of = (sku: string, forwarder = "Antara") => missingFreight(PRODUCTS.find((p) => p.sku === sku)!, forwarder, RATES)
  expect(of("Cervi-001")).toEqual([])
  expect(of("Cervi-001", "Half")).toEqual(["Half has no rate for Umum"])
  expect(of("Cervi-002")).toEqual(["CerviCloud Case has no box size", "CerviCloud Case has no freight category"])
})

describe("compareForwarders", () => {
  const list = items(["Cervi-001", 80], ["Lumi-001", 240], ["Calmi-001", 600])
  const compare = (rates: FreightRate[], what = list, usual = "Antara") => compareForwarders(what, PRODUCTS, rates, usual)

  it("gives every forwarder with all the prices, cheapest first", () => {
    expect(compare(RATES)).toEqual({
      options: [{ forwarder: "Antara", amount: 3_082_625 }, { forwarder: "Natindo", amount: 3_430_188 }],
      leftOut: [{ forwarder: "Half", missing: ["Half has no rate for Umum"] }],
    })
  })

  // An empty price read as 0 would make the wrong forwarder the cheapest.
  it("never takes a missing price as free, not even the usual forwarder's", () => {
    const without = RATES.filter((r) => !(r.forwarder === "Antara" && r.category === "Semi Garment"))
    expect(compare(without)).toEqual({
      options: [{ forwarder: "Natindo", amount: 3_430_188 }],
      leftOut: [
        { forwarder: "Antara", missing: ["Antara has no rate for Semi Garment"] },
        { forwarder: "Half", missing: ["Half has no rate for Umum"] },
      ],
    })
    // One without any price at all is named too.
    expect(compare(RATES, list, "Nobody").leftOut[0]).toEqual({
      forwarder: "Nobody", missing: ["Nobody has no rate for Umum", "Nobody has no rate for Semi Garment"],
    })
  })

  it("needs only the categories in the order, and puts the usual forwarder first at the same price", () => {
    const lumi = compare(RATES, items(["Lumi-001", 240]), "Natindo")
    expect(lumi).toEqual({
      options: [
        { forwarder: "Half", amount: 144_375 }, { forwarder: "Natindo", amount: 649_688 }, { forwarder: "Antara", amount: 649_688 },
      ],
      leftOut: [],
    })
  })
})
