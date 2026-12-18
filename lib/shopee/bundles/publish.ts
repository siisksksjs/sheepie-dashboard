import { OfferProblem } from "../problems"
import { second, send, type SendResult } from "../send"
import type { BundleClient, BundleTerms } from "./client"

const sorted = (itemIds: number[]) => [...itemIds].sort((a, b) => a - b).join()
const steps = ({ tiers }: BundleTerms) => tiers.map(({ pieces, percent }) => `${pieces}:${percent}`).join()

function difference(terms: BundleTerms, saved: BundleTerms): string | null {
  if (second(saved.start) !== second(terms.start) || second(saved.end) !== second(terms.end)) return "the dates"
  if (steps(saved) !== steps(terms)) return "the discount"
  if (saved.maxSets !== terms.maxSets) return "the number of sets"
  return sorted(saved.itemIds) === sorted(terms.itemIds) ? null : "the products"
}

/** Puts a bundle on Shopee and reads it back. One that is not exactly as approved is taken off again. */
export function publishBundle(
  terms: BundleTerms,
  { client, takenIds, onCreated }: { client: BundleClient; takenIds: () => Promise<Set<number>>; onCreated: (bundleId: number) => Promise<void> }
): Promise<SendResult> {
  return send("bundle", terms, {
    remote: client,
    takenIds,
    onCreated,
    create: () => client.create(terms),
    complete: async (bundleId) => {
      await client.addItems(bundleId, terms.itemIds)
      const changed = difference(terms, await client.read(bundleId))
      if (changed) throw new OfferProblem(`Shopee did not save ${changed} as approved, so the bundle was taken off again.`)
    },
  })
}
