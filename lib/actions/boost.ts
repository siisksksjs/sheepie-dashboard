"use server"

import { createBoostDeps } from "@/lib/shopee/boost/deps"
import type { ServiceResult } from "@/lib/shopee/extras/service"
import { signedIn } from "@/lib/shopee/extras/signed-in"
import { switchBoost } from "@/lib/shopee/boost/switch"

export async function setBoost(input: unknown): Promise<ServiceResult> {
  return signedIn("auto boost", (who) => switchBoost(input, who, createBoostDeps()))
}
