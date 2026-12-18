"use server"

import { createFlashDeps } from "@/lib/shopee/flash-sales/deps"
import type { ServiceResult } from "@/lib/shopee/extras/service"
import { signedIn } from "@/lib/shopee/extras/signed-in"
import { switchFlashSales } from "@/lib/shopee/flash-sales/switch"

export async function setFlashSales(input: unknown): Promise<ServiceResult> {
  return signedIn("flash sale", (who) => switchFlashSales(input, who, createFlashDeps()))
}
