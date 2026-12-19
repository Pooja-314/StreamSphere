import { config } from "../config";
import { AppError } from "../http/errors";
import { faults } from "./faults";

/** HTTP client for the FastAPI media/recommendation service, with timeout and service auth. */
export async function callMediaService<T>(path: string, body: unknown, timeoutMs = config.MEDIA_SERVICE_TIMEOUT_MS): Promise<T> {
  if (faults.mediaServiceDown) throw new AppError(503, "MEDIA_SERVICE_UNAVAILABLE", "Media service unavailable (simulated)");
  let res: Response;
  try {
    res = await fetch(`${config.MEDIA_SERVICE_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-token": config.INTERNAL_SERVICE_TOKEN },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new AppError(503, "MEDIA_SERVICE_UNAVAILABLE", `Media service unreachable: ${(err as Error).name}`);
  }
  const data = (await res.json().catch(() => ({}))) as T & { detail?: unknown };
  if (!res.ok) throw new AppError(res.status >= 500 ? 502 : 422, "MEDIA_SERVICE_ERROR", "Media service rejected the request", data.detail);
  return data;
}

export async function mediaServiceHealthy() {
  try {
    const r = await fetch(`${config.MEDIA_SERVICE_URL}/health`, { signal: AbortSignal.timeout(2000) });
    return r.ok && !faults.mediaServiceDown;
  } catch { return false; }
}
