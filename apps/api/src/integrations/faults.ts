/**
 * Fault-injection switches used ONLY by the incident simulation module (admin-only).
 * shortcut: in-process state, so faults affect only this API instance; move to Redis for multi-instance.
 */
export const faults = { storageOutage: false, cdnLatencyMs: 0, transcodeFailure: false, mediaServiceDown: false };
export type FaultName = keyof typeof faults;

/** Rolling latency samples for the CDN/stream path, used for p95 diagnostics. */
const samples: number[] = [];
export function recordLatency(ms: number) {
  samples.push(ms);
  if (samples.length > 500) samples.shift();
}
export function latencyStats() {
  if (!samples.length) return { count: 0, p50: 0, p95: 0, max: 0 };
  const s = [...samples].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { count: s.length, p50: at(0.5), p95: at(0.95), max: s[s.length - 1] };
}
export const resetLatency = () => { samples.length = 0; };
