import { afterEach, describe, expect, it, vi } from "vitest"

import { NOT_FOUND } from "@/lib/restock/tracking"

import { readTracking } from "./client"

/** Made up. The real answer holds these too, and nothing of them may come out. */
const PERSONAL = { nama: "Budi Contoh", tujuan: "Kota Contoh", kode_marking: "ZZ-MARK-99", tanggal: "x", image_url: "https://example.com/budi.jpg" }
const RECEIPT = "TEST1234"
const RANGE = { from: "2026-12-10", to: "2026-12-23" }

const remark = (over: object = {}) => ({
  panjang: "60.00", lebar: "40.00", tinggi: "30.50", nama_barang: ["LARTAS RINGAN"], kategori_barang: ["mask"], jumlah_karton: 2, total_volume: "0.100", ...over,
})
const data = (over: object = {}) => ({
  ...PERSONAL, no_resi: RECEIPT,
  tgl_stat1: "Sabtu, 12 Desember 2026, 11:30", tgl_stat2: "Minggu, 13 Desember 2026, 11:30", tgl_stat3: "Selasa, 15 Desember 2026, 13:20",
  tgl_stat4: "Selasa, 15 Desember 2026, 13:45", tgl_stat41: null, tgl_stat42: null, tgl_stat5: null, tgl_stat6: null, tgl_stat7: null, tgl_stat8: null, tgl_stat0: null,
  carton: 3, volume: 0.15000000000000002, remarks: [remark()], ...over,
})
const answer = (over: object = {}, status = 200) => Response.json({ code: status, message: "Success", data: data(over) }, { status })

const fetcher = vi.fn<typeof fetch>()
const read = (response: Response | Error, range = RANGE, receipt = RECEIPT) => {
  fetcher.mockReset().mockImplementation(async () => {
    if (response instanceof Error) throw response
    return response
  })
  return readTracking(receipt, range, 15_000, fetcher)
}
const none = Object.fromEntries(["1", "3", "4", "5", "6", "7", "8", "0"].map((stat) => [`tgl_stat${stat}`, null]))

afterEach(() => vi.restoreAllMocks())

describe("readTracking", () => {
  it("asks the forwarder's own address, plainly and without following it elsewhere", async () => {
    await read(answer())
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe("https://evatrack.com/api/v2/tracking/TEST1234")
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    // Exactly these: no name of the shop or of a person.
    expect(init?.headers).toEqual({ accept: "application/json", "user-agent": "shipment-tracking/1.0" })
  })

  it.each(["../admin", "test1234", "TEST 1234", "TEST1", "TEST1234?x=1", ""])("asks nothing for %j, which is no receipt number", async (receipt) => {
    expect((await read(answer(), RANGE, receipt)).found).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("reads the dates, the size and the boxes, and nothing else", async () => {
    expect(await read(answer())).toEqual({
      problem: null,
      found: {
        china_on: "2026-12-12", container_on: "2026-12-15", shipped_on: "2026-12-15", cartons: 3, volume_m3: 0.15,
        boxes: [{ categories: ["LARTAS RINGAN"], length: 60, width: 40, height: 30.5, cartons: 2 }],
      },
    })
  })

  it.each([
    ["1", "china_on"], ["3", "container_on"], ["4", "shipped_on"], ["5", "jakarta_on"], ["6", "jakarta_warehouse_on"],
    ["7", "jakarta_warehouse_on"], ["8", "jakarta_warehouse_on"], ["0", "delivered_on"],
  ])("reads step %s as %s", async (stat, column) => {
    const { found, problem } = await read(answer({ ...none, [`tgl_stat${stat}`]: "Sabtu, 19 Desember 2026, 15:05" }))
    expect(problem).toBeNull()
    expect(Object.entries(found!).filter(([name]) => name.endsWith("_on"))).toEqual([[column, "2026-12-19"]])
  })

  it("takes the first of the three days at the Jakarta warehouse, and leaves out steps nobody knows the meaning of", async () => {
    const { found } = await read(answer({
      ...none, tgl_stat6: "Sabtu, 19 Desember 2026, 15:10", tgl_stat7: "Minggu, 20 Desember 2026, 08:15", tgl_stat8: "Minggu, 20 Desember 2026, 11:50",
      tgl_stat2: "Minggu, 13 Desember 2026, 11:30", tgl_stat41: "Minggu, 13 Desember 2026, 11:30", tgl_stat42: "Minggu, 13 Desember 2026, 11:30",
    }))
    expect(Object.entries(found!).filter(([name]) => name.endsWith("_on"))).toEqual([["jakarta_warehouse_on", "2026-12-19"]])
  })

  it("takes null as not there yet", async () => {
    const { found, problem } = await read(answer(none))
    expect([Object.keys(found!), problem]).toEqual([["cartons", "volume_m3", "boxes"], null])
  })

  it.each([
    ["Januari", "01"], ["Februari", "02"], ["Maret", "03"], ["April", "04"], ["Mei", "05"], ["Juni", "06"],
    ["Juli", "07"], ["Agustus", "08"], ["September", "09"], ["Oktober", "10"], ["November", "11"], ["Desember", "12"],
  ])("knows %s", async (month, number) => {
    const { found } = await read(answer({ tgl_stat1: `Senin, 05 ${month} 2026, 09:40` }), { from: "2026-01-01", to: "2026-12-31" })
    expect(found?.china_on).toBe(`2026-${number}-05`)
  })

  it.each([
    ["30 February", "Senin, 30 Februari 2026, 09:40", "that cannot be read"],
    ["an English month", "Sat, 12 December 2026, 11:30", "that cannot be read"],
    ["another shape", "2026-12-12", "that cannot be read"],
    ["a number", 1766000000, "that cannot be read"],
    ["a missing field", undefined, "that cannot be read"],
    ["a day before the order", "Rabu, 09 Desember 2026, 11:30", "before the order date"],
    ["a day to come", "Kamis, 24 Desember 2026, 00:10", "in the future"],
  ])("leaves out %s and says so in its own words", async (_, tgl_stat1, why) => {
    const { found, problem } = await read(answer({ tgl_stat1 }))
    expect(found).not.toHaveProperty("china_on")
    expect(found?.container_on).toBe("2026-12-15")
    expect(problem).toBe(`Left out a date ${why}: At China warehouse.`)
  })

  it("names every date it leaves out", async () => {
    const { problem } = await read(answer({ tgl_stat3: "soon", tgl_stat8: "later", tgl_stat0: "Kamis, 24 Desember 2026, 00:10" }))
    expect(problem).toBe("Left out a date that cannot be read: In the container, At Jakarta warehouse. Left out a date in the future: Delivered.")
  })

  it("takes both ends of the range", async () => {
    const { found } = await read(answer({ tgl_stat1: "Kamis, 10 Desember 2026, 00:00", tgl_stat3: "Rabu, 23 Desember 2026, 23:59" }))
    expect(found).toMatchObject({ china_on: "2026-12-10", container_on: "2026-12-23" })
  })

  it.each([
    [{ carton: "3", volume: "0.150" }], [{ carton: 0, volume: 0 }], [{ carton: 2.5, volume: -1 }], [{ carton: null, volume: null }], [{ carton: undefined, volume: 1e9 }], [{ carton: null, volume: 0.0000004 }],
  ])("leaves out a size that is not one: %j", async (over) => {
    const { found } = await read(answer(over))
    expect(found).not.toHaveProperty("cartons")
    expect(found).not.toHaveProperty("volume_m3")
  })

  it("keeps only short plain text of a category, and what it can read of a box", async () => {
    const { found } = await read(answer({ remarks: [
      remark({ nama_barang: [`<b>A\u0000\n${"x".repeat(100)}`], panjang: "abc", lebar: null, tinggi: "0", jumlah_karton: "2" }),
      remark({ nama_barang: ["BARANG UMUM", "BARANG UMUM", " SEMI-GARMENT (quilt) "] }),
      remark({ nama_barang: "BARANG UMUM" }), null, "text",
    ] }))
    const [first, second, third, ...rest] = found!.boxes!
    expect(first).toEqual({ categories: [`<b>A ${"x".repeat(55)}`], length: null, width: null, height: null, cartons: null })
    expect(first.categories[0]).toHaveLength(60)
    expect(second.categories).toEqual(["BARANG UMUM", "SEMI-GARMENT (quilt)"])
    expect(third.categories).toEqual([])
    const [many] = (await read(answer({ remarks: [remark({ nama_barang: Array.from({ length: 10_000 }, (_, i) => `NAME ${i}`) })] }))).found!.boxes!
    expect(many.categories).toEqual(Array.from({ length: 10 }, (_, i) => `NAME ${i}`))
    expect(rest).toEqual([])
    expect((await read(answer({ remarks: undefined }))).found).not.toHaveProperty("boxes")
  })

  it("does not cut a sign in half, which the database would refuse", async () => {
    const { found } = await read(answer({ remarks: [remark({ nama_barang: [`${"x".repeat(59)}\u{1F4E6}y`] })] }))
    expect(found!.boxes![0].categories).toEqual([`${"x".repeat(59)}\u{1F4E6}`])
  })

  it("says that a number is not known", async () => {
    const unknown = () => Response.json({ code: 400, message: "Receipt not found", data: [] }, { status: 400 })
    expect(await read(unknown())).toEqual({ found: null, problem: NOT_FOUND })
    expect(NOT_FOUND).toMatch(/^Receipt not found\./)
  })

  const quiet = (name: string) => Object.assign(new Error("https://evatrack.com Budi Contoh"), { name })
  it.each<[string, () => Response | Error, string]>([
    ["HTML", () => new Response("<html>Budi Contoh</html>"), "Antara's answer could not be read."],
    ["an empty answer", () => new Response(""), "Antara's answer could not be read."],
    ["null", () => Response.json(null), "Antara's answer could not be read."],
    ["a list", () => Response.json({ code: 200, data: [] }), "Antara's answer could not be read."],
    ["no dates at all", () => Response.json({ code: 200, data: PERSONAL }), "Antara's answer could not be read."],
    ["another receipt", () => answer({ no_resi: "OTHER999" }), "Antara's answer could not be read."],
    ["more than 200 KB", () => new Response(JSON.stringify({ data: data(), more: "x".repeat(200_000) })), "Antara's answer could not be read."],
    ["another 400", () => Response.json({ message: "Budi Contoh" }, { status: 400 }), "Antara's tracking did not answer."],
    ["an error page", () => new Response("Budi Contoh", { status: 502 }), "Antara's tracking did not answer."],
    ["a redirect or no connection", () => quiet("TypeError"), "Antara's tracking did not answer."],
    ["silence", () => quiet("TimeoutError"), "Antara's tracking did not answer in time."],
  ])("fails without a word of the source after %s", async (_, make, problem) => {
    expect(await read(make())).toEqual({ found: null, problem })
  })

  it("stops reading an answer that does not end", async () => {
    let sent = 0
    const endless = new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(50_000)) } })
    expect((await read(new Response(endless))).found).toBeNull()
    expect(sent).toBeLessThan(10)
  })

  it("lets nothing personal out, whatever the answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const results = [await read(answer()), await read(answer({ tgl_stat1: "Budi Contoh", volume: "Kota Contoh" })), await read(new Response("ZZ-MARK-99", { status: 500 }))]
    expect(JSON.stringify([results, vi.mocked(console.error).mock.calls])).not.toMatch(/Budi|Kota Contoh|ZZ-MARK|example\.com/)
  })
})
