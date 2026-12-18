import type { FlashItem } from "@/lib/grow/flash-sales"
import type { FlashSales, FlashSlot } from "@/lib/grow/flash-sales-query"
import { formatMoment } from "@/lib/grow/format"
import { formatCurrency } from "@/lib/utils"
import { Empty, GrowSection, Warning } from "./data-note"
import { FlashSwitch } from "./flash-switch"
import { Tag } from "./tag"

const RESULT_TAG: Record<Exclude<FlashItem["result"], "on">, string> = {
  refused: "Refused by Shopee",
  left_out: "Left out",
  switched_off: "Switched off",
}

function SlotTag({ slot }: { slot: FlashSlot }) {
  if (slot.state === "failed") return <Tag variant="destructive">Not booked</Tag>
  if (slot.state === "booking") return <Tag variant="secondary">Booking</Tag>
  return slot.running ? <Tag variant="success">Running</Tag> : <Tag variant="warning">Booked</Tag>
}

function Slot({ slot }: { slot: FlashSlot }) {
  const on = slot.items.filter((item) => item.result === "on")
  const off = slot.items.filter((item) => item.result !== "on")
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <h3 className="num font-body text-[14.5px] font-bold leading-snug">
        {formatMoment(slot.start)} to {formatMoment(slot.end)} <SlotTag slot={slot} />
      </h3>
      {on.length > 0 && (
        <p className="num text-[13.5px] text-muted-foreground">
          {on.map((item) => `${item.label} at ${formatCurrency(item.flashPrice)}`).join(", ")}
        </p>
      )}
      {slot.state === "failed" && slot.message && <Warning>{slot.message}</Warning>}
      {off.map((item) => (
        <p key={item.modelId} className="text-[13.5px]">
          <Tag variant="secondary">{RESULT_TAG[item.result as keyof typeof RESULT_TAG]}</Tag> {item.label}
          {item.reason && <span className="text-muted-foreground">: {item.reason}</span>}
        </p>
      ))}
    </li>
  )
}

function LastRun({ lastRun }: Pick<FlashSales, "lastRun">) {
  if (!lastRun) return <p className="text-[12.5px] text-muted-foreground">Not run yet</p>
  if (lastRun.status === "failed") {
    return <p className="max-w-[40ch] text-[12.5px] text-[#9b2f1f]">Last run failed on {formatMoment(lastRun.at)}: {lastRun.message}</p>
  }
  return <p className="text-[12.5px] text-muted-foreground">Checked {formatMoment(lastRun.at)}</p>
}

export function FlashSalesSection({ settings, options, upcoming, results, lastRun, failedInARow }: FlashSales) {
  return (
    <GrowSection
      title="Daily flash sales"
      note={
        <>
          Every hour the dashboard books your shop&apos;s flash sale slots of the next 36 hours: {formatCurrency(settings.offAmount)} below each
          product&apos;s price, {settings.stock} {settings.stock === 1 ? "piece" : "pieces"} each, one per buyer. Flash sales you make in
          Seller Centre are left alone.
        </>
      }
      aside={settings.enabled ? <LastRun lastRun={lastRun} /> : undefined}
    >
      <div className="space-y-5">
        <FlashSwitch enabled={settings.enabled} options={options} offAmount={settings.offAmount} />
        {settings.enabled && failedInARow >= 3 && (
          <Warning>The hourly booking failed {failedInARow} times in a row, so new slots are not being booked.</Warning>
        )}
        {settings.enabled && upcoming.length === 0 && <Empty>No slots booked yet. The next hourly run books them.</Empty>}
        {upcoming.length > 0 && (
          <ul className="divide-y divide-primary/[0.08]">
            {upcoming.map((slot) => (
              <Slot key={slot.timeslotId} slot={slot} />
            ))}
          </ul>
        )}
        {results.slots > 0 && (
          <p className="num text-[14px]">
            Last 14 days: <strong>{results.slots}</strong> {results.slots === 1 ? "slot" : "slots"}, {results.clicks} product{" "}
            {results.clicks === 1 ? "click" : "clicks"}, {results.reminders} {results.reminders === 1 ? "reminder" : "reminders"},{" "}
            {results.sold} {results.sold === 1 ? "piece" : "pieces"} sold at the flash price
          </p>
        )}
      </div>
    </GrowSection>
  )
}
