"use client"

import { useEffect, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

/** Each tab is named after the part of the page that links point to. */
const TAB_IDS = ["plan", "restock-payments", "in-transit", "history"] as const
type TabId = (typeof TAB_IDS)[number]

/** An address that names no part is the page as it opens: the plan. One that names something else is not for the tabs. */
const linkedTab = (): TabId | undefined => (window.location.hash === "" ? "plan" : TAB_IDS.find((id) => window.location.hash === `#${id}`))

/** The page's parts as tabs. All of them stay in place, so that looking at another one does not lose what was typed. */
export function RestockTabs({ tabs }: { tabs: { id: TabId; label: ReactNode; content: ReactNode }[] }) {
  // The server does not see which part a link asks for, so the first render is always the plan.
  const [tab, setTab] = useState<TabId>("plan")

  /** Keeps the address on the open tab: a link to another one then always changes it, also when it is clicked twice. */
  function open(id: TabId) {
    setTab(id)
    window.history.replaceState(null, "", `#${id}`)
  }

  useEffect(() => {
    /** The browser cannot scroll to a part that was still hidden. */
    function follow() {
      const id = linkedTab()
      if (!id) return
      flushSync(() => (window.location.hash === "" ? setTab(id) : open(id)))
      document.getElementById(id)?.scrollIntoView()
    }
    function followClick() {
      follow()
      // The clicked link is hidden now, and the keyboard focus with it.
      const id = linkedTab()
      if (id) document.getElementById(id)?.closest<HTMLElement>("[role=tabpanel]")?.focus({ preventScroll: true })
    }
    // Without a part in the address the page stays where it is.
    const onLoad = requestAnimationFrame(() => { if (window.location.hash !== "") follow() })
    window.addEventListener("hashchange", followClick)
    return () => {
      cancelAnimationFrame(onLoad)
      window.removeEventListener("hashchange", followClick)
    }
  }, [])

  return (
    <Tabs value={tab} onValueChange={(next) => open(next as TabId)} className="min-w-0">
      {/* All four fit a narrow phone: a tab out of sight would not be found. */}
      <TabsList aria-label="Restock" className="max-sm:w-full max-sm:justify-between">
        {tabs.map(({ id, label }) => (
          <TabsTrigger key={id} value={id} className="px-2 text-[13px] sm:px-3.5 sm:text-sm">{label}</TabsTrigger>
        ))}
      </TabsList>
      {tabs.map(({ id, content }) => (
        <TabsContent key={id} forceMount value={id} className="mt-4 min-w-0 rounded-[22px] data-[state=inactive]:hidden">
          <div id={id} className="grid scroll-mt-20 grid-cols-[minmax(0,1fr)] gap-5">{content}</div>
        </TabsContent>
      ))}
    </Tabs>
  )
}
