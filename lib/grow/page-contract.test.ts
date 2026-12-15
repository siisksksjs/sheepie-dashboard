import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { MORE_HREFS, NAV_GROUPS } from "@/components/shell/nav-items"

describe("Grow in the menu", () => {
  it("is the first item of the Growth group and reachable on a phone", () => {
    expect(NAV_GROUPS.find((group) => group.label === "Growth")?.items[0]).toMatchObject({ href: "/grow", label: "Grow" })
    expect(MORE_HREFS).toContain("/grow")
    expect(readFileSync("app/(dashboard)/more/page.tsx", "utf8")).toContain('href: "/grow"')
  })
})
