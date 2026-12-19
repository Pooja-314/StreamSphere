import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config";

/**
 * Sandbox CDN URL signer (CloudFront/Akamai-style HMAC query signature).
 * Signed URLs only prove the URL was issued by us; every request is still re-checked against the
 * live playback session and entitlement in the stream route, so a leaked URL cannot outlive a revocation.
 */
export const cdn = {
  name: "sandbox-cdn (HMAC-signed origin URLs, no edge caching)",
  sign(path: string, ttlSec = config.STREAM_URL_TTL_SEC, now = Date.now()) {
    const exp = Math.floor(now / 1000) + ttlSec;
    const sig = createHmac("sha256", config.PLAYBACK_SIGNING_SECRET).update(`${path}:${exp}`).digest("base64url");
    return { url: `${config.PUBLIC_API_URL}${path}?exp=${exp}&sig=${sig}`, exp };
  },
  verify(path: string, exp: unknown, sig: unknown, now = Date.now()) {
    const e = Number(exp);
    if (!Number.isFinite(e) || typeof sig !== "string" || e * 1000 < now) return false;
    const expected = createHmac("sha256", config.PLAYBACK_SIGNING_SECRET).update(`${path}:${e}`).digest();
    const given = Buffer.from(sig, "base64url");
    return given.length === expected.length && timingSafeEqual(given, expected);
  },
};
