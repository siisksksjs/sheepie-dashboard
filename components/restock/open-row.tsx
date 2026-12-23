"use client"

import { ChevronDown } from "lucide-react"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"

import { Tag } from "@/components/grow/tag"
import { rowStatus, type RowStatus } from "@/lib/restock/bill-rows"
import { cn } from "@/lib/utils"
import { useWorkScope, WorkContext } from "./row-work"

const TONES = { bad: "destructive", warn: "warning", plain: "outline" } as const

export const StatusTag = ({ status: { text, tone } }: { status: RowStatus }) => <Tag variant={TONES[tone]}>{text}</Tag>

export function Facts({ label, lines }: { label: string; lines: ReactNode[] }) {
  if (lines.length === 0) return null
  return (
    <div className="grid gap-x-3 sm:grid-cols-[100px_minmax(0,1fr)]">
      <dt className="font-semibold text-muted-foreground">{label}</dt>
      {lines.map((line, i) => <dd key={i} className="min-w-0 break-words sm:col-start-2">{line}</dd>)}
    </div>
  )
}

/**
 * One line that opens the rest below it. What is in there stays when it is closed again, and what was typed, failed or
 * is being saved is said on the line. `actions` are beside the button, so that they do not toggle it.
 */
export function OpenRow({ id, title, facts, status, amount, actions, below, children }: {
  id: string
  title: string
  facts?: ReactNode[]
  status: RowStatus | null
  amount?: string
  /** `fill` opens the row with the cursor in its first field. */
  actions?: (isOpen: boolean, fill: () => void) => ReactNode
  /** Shown whether the row is open or not. */
  below?: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [wasOpened, setWasOpened] = useState(false)
  const { work, report } = useWorkScope()
  const shown = rowStatus(work, status)
  const panel = useId()

  function show(next: boolean) {
    setOpen(next)
    if (next) setWasOpened(true)
  }
  function fill() {
    flushSync(() => show(true))
    document.getElementById(panel)?.querySelector("input")?.focus()
  }

  return (
    <li data-row={id} className="py-1">
      <WorkContext.Provider value={report}>
        <div className="flex flex-wrap items-center gap-x-3">
          <button
            type="button"
            data-row-button
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => show(!open)}
            className="-mx-2 flex min-w-0 flex-1 basis-[250px] items-start justify-between gap-3 rounded-[14px] px-2 py-2.5 text-left transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="min-w-0">
              <span className="num block break-words text-[14.5px] font-bold leading-snug">{title}</span>{" "}
              {(facts || shown) && (
                <span className="num mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
                  {facts?.map((fact, i) => <span key={i}>{fact} </span>)}
                  {shown && <StatusTag status={shown} />}
                </span>
              )}
            </span>{" "}
            <span className="flex flex-none items-start gap-2.5">
              {amount && <span className="num text-[14.5px] font-semibold leading-snug">{amount}</span>}
              <ChevronDown aria-hidden className={cn("mt-0.5 size-4 flex-none text-muted-foreground transition-transform", open && "rotate-180")} />
            </span>
          </button>
          {actions && <div className="flex flex-wrap items-center gap-2 pl-2 max-sm:-ml-2 max-sm:pb-2">{actions(open, fill)}</div>}
        </div>
        {below}
        <div id={panel} hidden={!open} className="pb-4 pt-1">{wasOpened && children}</div>
      </WorkContext.Provider>
    </li>
  )
}

/** Between the rows of one list. */
export const RowHeading = ({ title, count }: { title: string; count: number }) => (
  <li className="pb-1 pt-5 first:pt-1">
    <h3 className="font-body text-[14px] font-bold">{title} <span className="num font-normal text-muted-foreground">({count})</span></h3>
  </li>
)

/** What is in a closed fold still has a size. */
const isShown = (element: Element) => element.checkVisibility()
const rowOf = (element: Element) => element.closest<HTMLElement>("[data-row]")

/**
 * Around a list of rows: when the thing that had the keyboard focus goes away, the focus goes to its row, wherever that
 * is now, else to the row that took its place. Else it would be back at the top of the page after every save.
 */
export function KeepFocus({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = box.current
    if (!root) return
    let last: { element: HTMLElement; row: string | undefined; index: number } | null = null
    const rows = () => [...root.querySelectorAll<HTMLElement>("[data-row]")].filter(isShown)
    const isUsable = (element: HTMLElement) => element.isConnected && isShown(element) && !element.matches(":disabled")

    function remember({ target }: FocusEvent) {
      const element = target as HTMLElement
      const row = rowOf(element)
      last = { element, row: row?.dataset.row, index: row ? rows().indexOf(row) : 0 }
    }
    /** He clicked elsewhere, if what he left is still there. */
    function forget({ target }: FocusEvent) {
      queueMicrotask(() => {
        if (last?.element === target && document.activeElement === document.body && isUsable(last.element)) last = null
      })
    }
    function restore() {
      if (!last || document.activeElement !== document.body) return
      const { element, row, index } = last
      if (isUsable(element)) return element.focus({ preventScroll: true })
      // A save in progress: the button comes back.
      if (element.isConnected && isShown(element)) return
      const now = rows()
      const next = now.find((other) => other.dataset.row === row) ?? now[Math.min(index, now.length - 1)]
      ;(next?.querySelector<HTMLElement>("[data-row-button]") ?? root)?.focus()
    }

    const watch = new MutationObserver(restore)
    watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] })
    root.addEventListener("focusin", remember)
    root.addEventListener("focusout", forget)
    return () => {
      watch.disconnect()
      root.removeEventListener("focusin", remember)
      root.removeEventListener("focusout", forget)
    }
  }, [])

  return <div ref={box} tabIndex={-1} className="min-w-0 focus:outline-none">{children}</div>
}
