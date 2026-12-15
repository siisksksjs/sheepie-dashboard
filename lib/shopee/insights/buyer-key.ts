import { createHmac } from "node:crypto"

const MIN_SECRET_LENGTH = 32

/**
 * The scrambled code stored instead of Shopee's buyer ID: the same buyer always
 * gets the same code, and it cannot be turned back without the secret.
 */
export function buyerKey(buyerUserId: number, secret: string): string {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SHOPEE_BUYER_HASH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`)
  }
  return createHmac("sha256", secret).update(String(buyerUserId)).digest("hex")
}
