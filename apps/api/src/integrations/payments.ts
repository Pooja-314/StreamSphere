import { createHmac, randomUUID } from "node:crypto";
import { config } from "../config";

/**
 * SANDBOX payment provider. No money moves and no card data is accepted.
 * Deterministic test tokens mirror common gateway sandboxes:
 *   tok_sandbox_success -> SUCCEEDED, tok_sandbox_decline -> DECLINED, tok_sandbox_error -> provider outage.
 * A production adapter (Stripe/Razorpay) would implement the same `charge` contract plus webhook verification.
 */
export interface ChargeResult { status: "SUCCEEDED" | "DECLINED"; providerRef: string; signature: string }
export class PaymentProviderError extends Error {}

export const paymentProvider = {
  name: "sandbox-payments (simulated, no real charges)",
  async charge(input: { amountCents: number; currency: string; token: string; idempotencyKey: string }): Promise<ChargeResult> {
    if (input.token === "tok_sandbox_error") throw new PaymentProviderError("Sandbox provider unavailable");
    const status = input.token === "tok_sandbox_decline" ? "DECLINED" : "SUCCEEDED";
    const providerRef = `sbx_${input.idempotencyKey.slice(0, 24)}_${randomUUID().slice(0, 8)}`;
    return { status, providerRef, signature: this.sign(`${providerRef}:${status}`) };
  },
  sign: (payload: string) => createHmac("sha256", config.PLAYBACK_SIGNING_SECRET).update(`pay:${payload}`).digest("hex"),
};
