import { planBoost } from "@/lib/grow/boost"
import { explain, logProblem } from "../problems"
import type { BoostClient } from "./client"
import type { BoostOutcome, BoostStore } from "./store"

export const NOT_CONNECTED = "Shopee is not connected right now."

export type BoostDeps = {
  store: BoostStore
  now: () => Date
  /** Null while the saved token is not usable. It never refreshes the token. */
  connect: () => Promise<BoostClient | null>
  sleep: (ms: number) => Promise<void>
}

/**
 * One hourly run: boost the chosen single listings whose 4-hour boost has ended,
 * waiting up to 4 minutes for one about to end. Listings boosted by hand are left alone.
 */
export async function runBoost(deps: BoostDeps): Promise<BoostOutcome> {
  const { store } = deps
  const settings = await store.settings()
  const runId = await store.runStarted(deps.now())
  const finish = async (outcome: Partial<BoostOutcome> & Pick<BoostOutcome, "status">): Promise<BoostOutcome> => {
    const full: BoostOutcome = { boosted: [], refused: [], message: null, ...outcome }
    await store.runFinished(runId, full, deps.now())
    return full
  }

  try {
    if (!settings.enabled) return finish({ status: "off" })
    const client = await deps.connect()
    if (!client) return finish({ status: "failed", message: NOT_CONNECTED })

    const plan = planBoost(settings.itemIds, await client.boosted())
    if (plan.now.length === 0) return finish({ status: "ok" })
    if (plan.waitMs > 0) {
      await deps.sleep(plan.waitMs)
      const latest = await store.settings()
      if (!latest.enabled) return finish({ status: "off" })
      plan.now = plan.now.filter((itemId) => latest.itemIds.includes(itemId))
    }

    // A refusal is noted per listing and does not fail the run: the others were still boosted.
    const answer = await client.boost(plan.now)
    if (answer.refused.length === 0) return finish({ status: "ok", boosted: answer.boosted })
    const count = answer.refused.length
    return finish({
      status: "ok",
      boosted: answer.boosted,
      refused: answer.refused,
      message: `Shopee did not boost ${count} ${count === 1 ? "listing" : "listings"}: ${answer.refused[0].reason}`,
    })
  } catch (error) {
    logProblem("Boost run", error)
    return finish({ status: "failed", message: explain(error, "auto boost") })
  }
}
