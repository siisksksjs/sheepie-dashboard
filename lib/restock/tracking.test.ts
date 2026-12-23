import { describe, expect, it } from "vitest"

import type { RestockTrackingRow } from "@/lib/types/database.types"

import type { Payment } from "./plan-money"
import { canTrack, checkedText, NOT_FOUND, parseReceipt, placeOf, sizeNotes, trackingNote } from "./tracking"

const receipt = (over: Partial<RestockTrackingRow> = {}): RestockTrackingRow => ({
  receipt: "TEST1234", batch_id: "b1", forwarder: "Antara", china_on: null, container_on: null, shipped_on: null, jakarta_on: null,
  jakarta_warehouse_on: null, delivered_on: null, cartons: null, volume_m3: null, boxes: null, checked_at: "2026-12-22T23:10:00Z", problem: null,
  asked_at: "2026-12-20T00:00:00Z", ...over,
})
const china = receipt({ china_on: "2026-12-14" })
const ship = receipt({ china_on: "2026-12-09", container_on: "2026-12-12", shipped_on: "2026-12-13" })

describe("a typed receipt number", () => {
  it.each([
    ["ABCD1234", "ABCD1234"], [" abcd 1234\u00a0", "ABCD1234"], ["\u200bABC123", "ABC123"], ["ABC12", null], ["A".repeat(17), null], ["ABC-1234", null],
    ["../ABC1234", null], ["", null], [null, null], [12345678, null],
  ])("%j", (typed, read) => expect(parseReceipt(typed)).toBe(read))
})

describe("where a shipment is by its receipts", () => {
  it.each<[string, RestockTrackingRow[], [string | null, string | null]]>([
    ["no receipt", [], [null, null]],
    ["not there yet", [receipt()], [null, null]],
    ["in China", [china], ["china_on", "2026-12-14"]],
    ["in the container", [{ ...china, container_on: "2026-12-19" }], ["container_on", "2026-12-19"]],
    ["at sea", [ship], ["shipped_on", "2026-12-13"]],
    ["in Jakarta", [{ ...ship, jakarta_on: "2026-12-17" }], ["jakarta_on", "2026-12-17"]],
    ["at the Jakarta warehouse", [{ ...ship, jakarta_warehouse_on: "2026-12-19" }], ["jakarta_warehouse_on", "2026-12-19"]],
    ["delivered, with steps missing", [receipt({ delivered_on: "2026-12-20" })], ["delivered_on", "2026-12-20"]],
    ["the least far of two", [ship, china], ["china_on", "2026-12-14"]],
    ["the later of two equally far", [ship, { ...ship, shipped_on: "2026-12-15" }], ["shipped_on", "2026-12-15"]],
    ["one of two not there yet", [ship, receipt()], [null, null]],
  ])("%s", (_, receipts, [column, since]) => {
    const place = placeOf(receipts)
    expect([place.step?.column ?? null, place.since]).toEqual([column, since])
  })

  it("knows the day in China once every receipt has one: the last of them", () => {
    expect(placeOf([ship, china]).chinaOn).toBe("2026-12-14")
    expect(placeOf([china, receipt()]).chinaOn).toBeNull()
    expect(placeOf([china, receipt({ shipped_on: "2026-12-20" })]).chinaOn).toBeNull()
    expect(placeOf([]).chinaOn).toBeNull()
  })
})

describe("what is wrong with the readings", () => {
  const TODAY = "2026-12-23"
  const read = (checked_at: string | null, problem: string | null = null) => receipt({ checked_at, problem })

  it.each<[string, RestockTrackingRow[], string | null]>([
    ["no receipt", [], null],
    ["read this morning", [read("2026-12-22T23:10:00Z")], null],
    // 06:10 on 21 December in Jakarta.
    ["read two days ago", [read("2026-12-20T23:10:00Z")], null],
    ["read three days ago", [read("2026-12-19T23:10:00Z", "Antara's tracking did not answer.")], "Tracking not updated since Dec 20"],
    ["one of two is old", [read("2026-12-22T23:10:00Z"), read("2026-12-18T23:10:00Z")], "Tracking not updated since Dec 19"],
    ["never read", [read(null)], "Tracking not read yet"],
    ["failed from the start", [read(null, "Antara's tracking did not answer.")], "Tracking not read yet"],
    ["not known", [read("2026-12-22T23:10:00Z"), read(null, NOT_FOUND)], "Receipt TEST1234 not found"],
    ["known before, not found today", [read("2026-12-22T23:10:00Z", NOT_FOUND)], null],
  ])("%s", (_, receipts, note) => expect(trackingNote(receipts, TODAY)).toBe(note))

  it("says when it was read, in Jakarta", () => {
    expect(checkedText("2026-12-22T23:10:00+00:00", TODAY)).toBe("Checked Dec 23, 06:10")
    expect(checkedText("2026-12-22T16:59:59Z", TODAY)).toBe("Checked Dec 22, 23:59")
    expect(checkedText(null, TODAY)).toBe("Not read yet")
  })
})

describe("the size and category they recorded beside ours", () => {
  const product = (sku: string, over: object = {}) => ({
    sku, is_planned: true, carton_size: 1, min_quantity: 1, supplier_cost: null, packaging_cost: null, freight_category: "Semi Garment" as string | null,
    box_pieces: 80 as number | null, box_length_cm: 55, box_width_cm: 35, box_height_cm: 25, box_varies: false, ships_inside: false, costs_checked_on: "2026-12-22", ...over,
  })
  const noBox = { box_pieces: null, box_length_cm: null, box_width_cm: null, box_height_cm: null }
  const rate = (forwarder: string, category: string) => ({ id: forwarder + category, forwarder, category, rate_per_m3: 1 })
  const plan = {
    payments: [] as Payment[], recentlyInBalance: [] as Payment[], shipmentsWithoutFreight: [{ batchId: "b1" }], names: {},
    productRows: [product("Lumi"), product("Cervi", { freight_category: "Umum", box_pieces: 10, box_length_cm: 50, box_width_cm: 40, box_height_cm: 40 }), product("Case", { ...noBox, freight_category: null, ships_inside: true }),
      product("Calmi", { freight_category: "Umum", box_pieces: 600, box_length_cm: 45, box_width_cm: 35, box_height_cm: 35, box_varies: true }), product("New", noBox)],
    freightRates: [rate("Antara", "Umum"), rate("Antara", "Semi Garment"), rate("Natindo", "LARTAS RINGAN")],
  }
  const box = (...categories: string[]) => ({ categories, length: 60, width: 40, height: 30, cartons: 1 })
  const size = (volume_m3: number | null, cartons: number | null, ...categories: string[]) => receipt({ volume_m3, cartons, boxes: categories.map((category) => box(category)) })
  const goods = (sku: string, quantity: number, mode: "sea" | "air" | null = "sea") => ({ id: "b1", shipping_mode: mode, items: [{ sku, quantity }] })
  const lumi = goods("Lumi", 240) // 3 boxes, 0.144375 m³
  const notes = (receipts: RestockTrackingRow[], shipment = lumi, over: object = {}) => sizeNotes(receipts, shipment, { ...plan, ...over } as never)
  const BIGGER = "Antara measured 0.170 m³, we count 0.144 m³. Ask before the bill comes."

  it("says both when both differ, the category first: it changes the price", () => {
    expect(notes([size(0.17, 3, "LARTAS RINGAN", "LARTAS RINGAN")])).toEqual(["Antara calls this LARTAS RINGAN, which has no price here.", BIGGER])
  })

  it("compares each name of a box by itself", () => {
    const named = (...names: string[]) => notes([receipt({ boxes: [box(...names)] })])
    expect(named("SEMI-GARMENT (quilt)", "Semi Garment")).toEqual([])
    expect(named("SEMI-GARMENT (quilt)", "LARTAS RINGAN")).toEqual(["Antara calls this LARTAS RINGAN, which has no price here."])
    expect(named("BARANG UMUM", "SEMI-GARMENT (quilt)")).toEqual(["Antara calls this BARANG UMUM, we count Semi Garment. Ask before the bill comes."])
  })

  it("sends him to the bill once a real one is there", () => {
    const bill = (isEstimate: boolean, batchId = "b1") => ({ batchId, kind: "freight", isEstimate, boxes: null })
    const said = (over: object) => notes([size(0.17, 3, "BARANG UMUM")], lumi, { shipmentsWithoutFreight: [], ...over }).map((note) => note.split(". ").at(-1))
    const [before, after] = [["Ask before the bill comes.", "Ask before the bill comes."], ["Check it against the bill.", "Check it against the bill."]]
    expect(said({ payments: [bill(true)] })).toEqual(before)
    expect(said({ payments: [bill(false)] })).toEqual(after)
    expect(said({ payments: [bill(true)], recentlyInBalance: [bill(false)] })).toEqual(after)
    // Paid so long ago that the plan does not list it any more.
    expect(said({ payments: [bill(true, "b2")] })).toEqual(after)
    expect(said({ shipmentsWithoutFreight: [{ batchId: "b1" }], payments: [bill(false, "b2")] })).toEqual(before)
  })

  it.each<[string, RestockTrackingRow[], string[]]>([
    ["the same", [size(0.144, 3, "SEMI-GARMENT (quilt)")], []],
    ["5% more", [size(0.144375 * 1.05, 3, "Semi-Garment")], []],
    ["a little over 5%", [size(0.152, 3)], ["Antara measured 0.152 m³, we count 0.144 m³. Ask before the bill comes."]],
    ["less", [size(0.1, 3)], []],
    ["another number of boxes", [size(0.144, 2)], ["Antara counted 2 boxes, we count 3. Ask before the bill comes."]],
    ["one line for a bigger volume in more boxes", [size(0.17, 4)], [BIGGER]],
    ["another category with a price", [size(0.144, 3, "BARANG UMUM")], ["Antara calls this BARANG UMUM, we count Semi Garment. Ask before the bill comes."]],
    ["two receipts together", [size(0.1, 1), size(0.07, 2)], [BIGGER]],
    ["one of two not measured", [size(0.17, 3), size(null, null)], []],
    ["nothing recorded", [size(null, null)], []],
    ["no receipt", [], []],
  ])("%s", (_, receipts, expected) => expect(notes(receipts)).toEqual(expected))

  it("says one box in the singular", () => {
    expect(notes([size(0.05, 1)], goods("Lumi", 160))).toEqual(["Antara counted 1 box, we count 2. Ask before the bill comes."])
  })

  it("counts goods that travel inside other boxes as the freight does", () => {
    const shipment = { ...goods("Cervi", 90), items: [{ sku: "Cervi", quantity: 90 }, { sku: "Case", quantity: 20 }] }
    expect(notes([size(0.72, 9, "BARANG UMUM")], shipment)).toEqual([])
    expect(notes([size(0.9, 9, "BARANG UMUM")], shipment)).toEqual(["Antara measured 0.900 m³, we count 0.720 m³. Ask before the bill comes."])
  })

  it("does not hold a number of boxes against a box that varies", () => {
    expect(notes([size(0.056, 1, "BARANG UMUM")], goods("Calmi", 600))).toEqual([])
    expect(notes([size(0.056, 2, "BARANG UMUM")], goods("Calmi", 600))).toEqual([])
    expect(notes([size(0.07, 2)], goods("Calmi", 600))).toHaveLength(1)
  })

  it("takes the boxes that were typed for this shipment", () => {
    const bill = { batchId: "b1", kind: "freight", boxes: [{ skus: ["Lumi"], boxes: 2, lengthCm: 50, widthCm: 50, heightCm: 40 }] }
    expect(notes([size(0.2, 2)], lumi, { payments: [bill] })).toEqual([])
    expect(notes([size(0.2, 2)], lumi, { recentlyInBalance: [bill] })).toEqual([])
    expect(notes([size(0.2, 2)], lumi, { payments: [{ ...bill, batchId: "b2" }] })).toHaveLength(1)
    expect(notes([size(0.2, 3)], lumi, { payments: [{ ...bill, boxes: [] }] })).toHaveLength(1)
  })

  it("says nothing when ours is not known, or by air", () => {
    expect(notes([size(9, 9)], goods("New", 10))).toEqual([])
    expect(notes([size(9, 9, "LARTAS RINGAN")], goods("Unknown", 10))).toEqual([])
    expect(notes([size(9, 9, "LARTAS RINGAN")], goods("Lumi", 240, "air"))).toEqual([])
    expect(sizeNotes([size(9, 9)], lumi, null)).toEqual([])
    expect(notes([size(9, 9)], goods("Lumi", 240, null))).toHaveLength(1)
  })

  it("takes their word for a category once it has a price", () => {
    const freightRates = [...plan.freightRates, rate("Antara", "Lartas ringan")]
    expect(notes([size(0.144, 3, "LARTAS RINGAN")], lumi, { freightRates })).toEqual(["Antara calls this LARTAS RINGAN, we count Semi Garment. Ask before the bill comes."])
    const productRows = [product("Lumi", { freight_category: "Lartas ringan" })]
    expect(notes([size(0.144, 3, "LARTAS RINGAN")], lumi, { freightRates, productRows })).toEqual([])
  })
})

it("offers a receipt number only where Antara carries the goods", () => {
  const settings = { default_forwarder: "Antara" }
  const bill = (forwarder: string | null) => ({ batchId: "b1", kind: "freight", forwarder })
  const can = (payments: object[], usual = settings) => canTrack("b1", { payments, recentlyInBalance: [], settings: usual } as never)
  expect([can([]), can([bill("Antara")]), can([bill(null)]), canTrack("b1", null)]).toEqual([true, true, true, true])
  expect([can([bill("Natindo")]), can([], { default_forwarder: "Natindo" })]).toEqual([false, false])
  expect(can([{ ...bill("Natindo"), batchId: "b2" }])).toBe(true)
})
