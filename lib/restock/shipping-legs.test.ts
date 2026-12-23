import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

import { averageLegs, averageText, deliveredGoods, hasForwarderDate, legsText, measuredLegs, orderedText, receivedProblem, shippingLegs, stageOf, stages, whereText, withReceipts, type ShipmentDates } from "./shipping-legs"

const TODAY = "2026-12-23"
const onTheWay = (order: string, received?: string | null): ShipmentDates => ({
  order_date: order, arrival_date: null, restock_status: "in_transit", shipping_mode: "sea", forwarder_received_date: received,
})
const arrived = (
  order: string, received: string | null | undefined, arrival: string | null, mode: ShipmentDates["shipping_mode"] = "sea",
): ShipmentDates => ({ order_date: order, arrival_date: arrival, restock_status: "arrived", shipping_mode: mode, forwarder_received_date: received })

describe("the two parts of a shipment", () => {
  it.each<[string, ShipmentDates, ReturnType<typeof shippingLegs>, string | null]>([
    ["arrived with all dates", arrived("2026-10-01", "2026-10-07", "2026-11-10"), { sellerDays: 6, shippingDays: 34, waiting: null }, "Seller 6 days · Shipping 34 days"],
    ["on the ship", onTheWay("2026-12-04", "2026-12-10"), { sellerDays: 6, shippingDays: 13, waiting: "shipping" }, "Seller 6 days · on the way for 13 days"],
    ["still with the seller", onTheWay("2026-12-18", null), { sellerDays: 5, shippingDays: null, waiting: "seller" }, "With the seller for 5 days"],
    ["one day each", arrived("2026-10-01", "2026-10-02", "2026-10-03", "air"), { sellerDays: 1, shippingDays: 1, waiting: null }, "Seller 1 day · Shipping 1 day"],
    ["at the warehouse today", onTheWay("2026-12-22", TODAY), { sellerDays: 1, shippingDays: 0, waiting: "shipping" }, "Seller 1 day · on the way since today"],
    ["ordered today", onTheWay(TODAY, null), { sellerDays: 0, shippingDays: null, waiting: "seller" }, "With the seller since today"],
    ["all on one day", arrived("2026-10-01", "2026-10-01", "2026-10-01"), { sellerDays: 0, shippingDays: 0, waiting: null }, "Seller 0 days · Shipping 0 days"],
    ["arrived without the date", arrived("2026-10-01", null, "2026-11-10"), { sellerDays: null, shippingDays: null, waiting: null }, null],
    ["arrived on an unknown day", arrived("2026-10-01", "2026-10-07", null), { sellerDays: 6, shippingDays: null, waiting: null }, "Seller 6 days"],
    ["an order dated in the future", onTheWay("2026-12-25", null), { sellerDays: null, shippingDays: null, waiting: "seller" }, null],
  ])("%s", (_, shipment, legs, text) => {
    expect(shippingLegs(shipment, TODAY)).toEqual(legs)
    expect(legsText(shipment, TODAY)).toBe(text)
  })

  it.each([
    ["the order moved past it", onTheWay("2026-12-10", "2026-12-09")],
    ["the order moved past it, arrived", arrived("2026-10-12", "2026-10-11", "2026-11-10")],
    ["it arrived before it", arrived("2026-10-01", "2026-11-11", "2026-11-10")],
    ["it is after today", onTheWay("2026-12-01", "2026-12-24")],
  ])("asks to check the dates when %s", (_, shipment) => {
    expect(shippingLegs(shipment, TODAY)).toEqual({ sellerDays: null, shippingDays: null, waiting: null })
    expect(legsText(shipment, TODAY)).toBe("Check the dates")
  })

  it("adds up to the whole time across a year's end", () => {
    const { sellerDays, shippingDays } = shippingLegs(arrived("2026-12-28", "2027-01-03", "2027-02-07"), "2027-03-01")
    expect([sellerDays, shippingDays]).toEqual([6, 35])
  })
})

describe("where a shipment is", () => {
  const seller = onTheWay("2026-12-09", null)
  const china = onTheWay("2026-12-04", "2026-12-14")
  const other = onTheWay("2026-12-18")

  it("groups the shipments, without the empty groups", () => {
    expect(stages([china, other, seller, { ...china, order_date: "2026-12-06" }])).toEqual([
      { id: "seller", label: "With the seller", shipments: [seller] },
      { id: "china", label: "At the China warehouse", shipments: [china, { ...china, order_date: "2026-12-06" }] },
      { id: "other", label: "Other shipments", shipments: [other] },
    ])
    expect(stages([china]).map(({ id }) => id)).toEqual(["china"])
    expect(stages([])).toEqual([])
  })

  describe("with receipts", () => {
    const none = { china_on: null, container_on: null, shipped_on: null, jakarta_on: null, jakarta_warehouse_on: null, delivered_on: null }
    const tracked = (shipment: ShipmentDates, ...days: object[]) => ({ ...shipment, receipts: days.map((day) => ({ ...none, ...day })) }) as ShipmentDates
    const [atSea, inJakarta] = [{ china_on: "2026-12-14", shipped_on: "2026-12-19" }, { china_on: "2026-12-14", jakarta_warehouse_on: "2026-12-20" }]

    it("groups in the order they travel", () => {
      const list = [other, tracked(china, { delivered_on: TODAY }), tracked(china, inJakarta), tracked(china, atSea), china, seller]
      expect(stages(list).map(({ label }) => label)).toEqual([
        "With the seller", "At the China warehouse", "On the way to Indonesia", "In Jakarta", "Delivered, count it and press Receive", "Other shipments",
      ])
    })

    it.each<[string, ShipmentDates, string, string]>([
      ["the container still counts as China", tracked(china, { china_on: "2026-12-14", container_on: "2026-12-19" }), "china", "In the container since Dec 19"],
      ["at sea", tracked(china, atSea), "ship", "On the way to Indonesia since Dec 19"],
      ["in Jakarta", tracked(china, inJakarta), "jakarta", "At Jakarta warehouse since Dec 20"],
      ["delivered", tracked(china, { delivered_on: "2026-12-22" }), "delivered", "Delivered Dec 22"],
      ["the least far of two", tracked(china, inJakarta, atSea), "ship", "On the way to Indonesia since Dec 19"],
      ["tracking ahead of an empty date", tracked(seller, atSea), "ship", "On the way to Indonesia since Dec 19"],
      ["tracking knows nothing: the typed date", tracked(china, {}), "china", "At China warehouse since Dec 14"],
      ["one of two not there: the typed date", tracked(china, atSea, {}), "china", "At China warehouse since Dec 14"],
      ["tracking knows nothing, no date", tracked(seller, {}), "seller", "With the seller for 14 days"],
      ["no receipt", tracked(seller), "seller", "With the seller for 14 days"],
    ])("%s", (_, shipment, id, text) => {
      expect(stageOf(shipment).id).toBe(id)
      expect(whereText(shipment, TODAY)).toBe(text)
    })
  })

  it("moves with the date", () => {
    expect(stageOf(seller).id).toBe("seller")
    expect(stageOf({ ...seller, forwarder_received_date: TODAY }).id).toBe("china")
  })

  it.each([
    ["with the seller", seller, "With the seller for 14 days"],
    ["ordered today", onTheWay(TODAY, null), "With the seller since today"],
    ["past the warehouse", china, "At China warehouse since Dec 14"],
    ["without a forwarder", other, "Ordered Dec 18"],
    ["ordered ahead", onTheWay("2026-12-30", null), "Ordered Dec 30"],
    ["with dates in the wrong order", onTheWay("2026-12-20", "2026-12-14"), "Check the dates"],
  ])("says it in the row of one %s", (_, shipment, text) => expect(whereText(shipment, TODAY)).toBe(text))
})

it("says how long ago an order was", () => {
  expect(["2026-12-10", "2026-12-22", TODAY, "2026-12-30"].map((date) => orderedText(date, TODAY))).toEqual(["Dec 10, 13 days ago", "Dec 22, 1 day ago", "Today", "Dec 30"])
})

describe("the averages", () => {
  it("averages sea and air apart, sea first, over arrived shipments with fitting dates", () => {
    expect(averageLegs([
      arrived("2026-10-01", "2026-10-04", "2026-10-10", "air"),
      arrived("2026-10-01", "2026-10-06", "2026-11-08"), // 5 and 33
      arrived("2026-10-01", "2026-10-09", "2026-11-13"), // 8 and 35
      arrived("2026-10-01", null, "2026-11-13"),
      arrived("2026-10-01", undefined, "2026-11-13"),
      arrived("2026-10-01", "2026-10-06", null),
      arrived("2026-10-07", "2026-10-06", "2026-11-13"),
      arrived("2026-10-01", "2026-11-14", "2026-11-13"),
      onTheWay("2026-12-01", "2026-12-20"),
    ])).toEqual([
      { mode: "sea", sellerDays: 7, shippingDays: 34, count: 2 },
      { mode: "air", sellerDays: 3, shippingDays: 6, count: 1 },
    ])
  })

  it("does not guess how an old shipment without a mode travelled", () => {
    expect(averageLegs([arrived("2026-10-01", "2026-10-07", "2026-11-10", null)])).toEqual([{ mode: null, sellerDays: 6, shippingDays: 34, count: 1 }])
  })

  it("has none without a complete shipment", () => {
    expect(averageLegs([onTheWay("2026-12-01", "2026-12-20"), arrived("2026-10-01", null, "2026-11-13")])).toEqual([])
  })

  it("says them in words", () => {
    expect(averageText({ mode: "sea", sellerDays: 6, shippingDays: 34, count: 4 })).toBe("Sea: seller 6 days, shipping 34 days, from 4 shipments")
    expect(averageText({ mode: "air", sellerDays: 1, shippingDays: 5, count: 1 })).toBe("Air: seller 1 day, shipping 5 days, from 1 shipment")
    expect(averageText({ mode: null, sellerDays: 6, shippingDays: 34, count: 2 })).toBe("Sea or air not recorded: seller 6 days, shipping 34 days, from 2 shipments")
  })
})

describe("a China warehouse date that the tracking filled in", () => {
  const nowhere = { receipt: "BBBB2222", batch_id: "b1", china_on: null, container_on: null, shipped_on: null, jakarta_on: null, jakarta_warehouse_on: null, delivered_on: null }
  const there = { ...nowhere, receipt: "AAAA1111", china_on: "2026-12-09", shipped_on: "2026-12-13" }
  const filled = { ...onTheWay("2026-12-02", "2026-12-09"), id: "b1", china_filled_on: "2026-12-09" as string | null | undefined }
  const typed = { ...filled, china_filled_on: null }
  const at = (shipment: typeof filled, ...tracking: object[]) => {
    const shown = withReceipts(shipment, tracking as never)
    return [stageOf(shown).id, whereText(shown, TODAY), legsText(shown, TODAY)]
  }
  const SELLER = "With the seller for 21 days"

  it("does not stand in for a receipt that is in no warehouse yet", () => {
    expect(at(filled, there, nowhere)).toEqual(["seller", SELLER, SELLER])
    expect(at(filled, nowhere)).toEqual(["seller", SELLER, SELLER])
  })

  it("counts once every receipt has a day, and without a receipt", () => {
    expect(at(filled, there)).toEqual(["ship", "On the way to Indonesia since Dec 13", "Seller 7 days · on the way for 14 days"])
    const china = ["china", "At China warehouse since Dec 9", "Seller 7 days · on the way for 14 days"]
    expect(at(filled)).toEqual(china)
    expect(at(filled, { ...nowhere, batch_id: "b2" })).toEqual(china)
  })

  it("counts when he typed it, and before the database knows which it is", () => {
    for (const shipment of [typed, { ...filled, china_filled_on: undefined }]) expect(at(shipment, there, nowhere)[0]).toBe("china")
    expect(withReceipts(onTheWay("2026-12-02") as typeof filled, [nowhere] as never).forwarder_received_date).toBeUndefined()
  })

  it("leaves the shipments as they are without the tracking", () => {
    expect(withReceipts(filled, null)).toBe(filled)
  })

  it("is left out of the averages then", () => {
    const done = { ...arrived("2026-12-02", "2026-12-09", "2026-12-22"), id: "b1", china_filled_on: "2026-12-09" }
    const measured = (...tracking: object[]) => measuredLegs([withReceipts(done, tracking as never)])
    expect(measured(there, nowhere)).toEqual([])
    expect(measured(there)).toEqual([{ mode: "sea", sellerDays: 7, shippingDays: 13, count: 1 }])
  })
})

describe("which dates are taken", () => {
  const RANGE = "Choose a date from the order date to today."
  const waiting = onTheWay("2026-12-05")
  const done = arrived("2026-10-01", null, "2026-11-10")

  it.each([
    ["2026-12-05", waiting, null],
    [TODAY, waiting, null],
    ["2026-12-04", waiting, RANGE],
    ["2026-12-24", waiting, RANGE],
    ["2026-11-10", done, null],
    ["2026-11-11", done, "It cannot be after the arrival date."],
    ["2026-09-30", done, RANGE],
    ["2026-12-24", done, RANGE],
    ["2026-11-11", arrived("2026-10-01", null, null), null],
    ["2026-02-30", waiting, RANGE],
    ["5 Dec", waiting, RANGE],
    ["", waiting, RANGE],
    [20261206, waiting, RANGE],
  ])("%s", (receivedOn, shipment, problem) => {
    expect(receivedProblem(receivedOn, shipment, TODAY)).toBe(problem)
  })
})

describe("the migration", () => {
  const sql = async (name: string) => (await readFile(`supabase/migrations/${name}.sql`, "utf8")).replace(/--.*$/gm, "").trim()

  it("adds one empty column and does nothing else", async () => {
    expect(await sql("20261222000150_add_forwarder_received_date")).toBe(
      "ALTER TABLE inventory_purchase_batches ADD COLUMN forwarder_received_date DATE;",
    )
  })
})

describe("before the database has the China warehouse column", () => {
  const old = (order_date: string): ShipmentDates => ({ order_date, arrival_date: "2026-11-10", restock_status: "arrived", shipping_mode: "sea" })
  const known = (received: string | null): ShipmentDates => ({ ...old("2026-10-01"), forwarder_received_date: received })

  it("measures nothing, rather than say that no shipment has its dates", () => {
    expect(hasForwarderDate(old("2026-10-01"))).toBe(false)
    expect(measuredLegs([old("2026-10-01"), old("2026-10-05")])).toBeNull()
  })

  it("measures once one shipment has the column, and before the first shipment", () => {
    expect(hasForwarderDate(known(null))).toBe(true)
    expect(measuredLegs([known(null)])).toEqual([])
    expect(measuredLegs([])).toEqual([])
    expect(measuredLegs([known("2026-10-07")])).toEqual([{ mode: "sea", sellerDays: 6, shippingDays: 34, count: 1 }])
  })
})

describe("deliveredGoods", () => {
  it("lists what the forwarder has delivered and nobody has received", () => {
    const receipt = (delivered_on: string | null) => ({ china_on: "2026-11-10", delivered_on })
    const goods = (shipment: ShipmentDates, ...receipts: object[]) =>
      ({ ...shipment, receipts, items: [{ sku: "Cozy-001", quantity: 40, id: "i1" }, { sku: "Cervi-002", quantity: 20, id: "i2" }] }) as never
    expect(deliveredGoods([
      goods(onTheWay("2026-11-07", "2026-11-10"), receipt("2026-12-22")), goods(onTheWay("2026-11-03", "2026-11-10"), receipt("2026-12-22"), receipt(null)),
      goods(onTheWay("2026-11-04", "2026-11-10")), goods(arrived("2026-11-05", "2026-11-10", "2026-12-22"), receipt("2026-12-22")),
    ])).toEqual([{ sku: "Cozy-001", orderDate: "2026-11-07", quantity: 40 }, { sku: "Cervi-002", orderDate: "2026-11-07", quantity: 20 }])
  })
})
