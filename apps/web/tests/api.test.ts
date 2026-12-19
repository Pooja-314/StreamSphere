import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, setAccessToken } from "@/lib/api";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
afterEach(() => { vi.restoreAllMocks(); setAccessToken(null); });

describe("api client", () => {
  it("attaches the bearer token and idempotency key", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(200, { success: true, data: { ok: 1 } }));
    setAccessToken("abc");
    await api("/playback/authorize", { method: "POST", body: { a: 1 }, idempotencyKey: "key-12345678" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("/api/v1/playback/authorize");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer abc");
    expect((init!.headers as Record<string, string>)["idempotency-key"]).toBe("key-12345678");
  });

  it("refreshes once on 401 and retries the request", async () => {
    const f = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(json(401, { success: false, error: { code: "TOKEN_INVALID", message: "expired" } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { accessToken: "new" } }))
      .mockResolvedValueOnce(json(200, { success: true, data: [1] }));
    const r = await api<number[]>("/me/watchlist");
    expect(r.data).toEqual([1]);
    expect(f.mock.calls[1][0]).toBe("/api/v1/auth/refresh");
    expect((f.mock.calls[2][1]!.headers as Record<string, string>).authorization).toBe("Bearer new");
  });

  it("throws ApiError with the server error code", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(403, { success: false, error: { code: "SUBSCRIPTION_EXPIRED", message: "Your subscription has expired" } }));
    await expect(api("/playback/authorize", { method: "POST", body: {}, retry: false })).rejects.toMatchObject({ status: 403, code: "SUBSCRIPTION_EXPIRED" } satisfies Partial<ApiError>);
  });
});
