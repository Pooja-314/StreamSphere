import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());
import { PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import config from "../next.config";

describe("/api proxy rewrite", () => {
  it("forwards /api/* to the configured API origin, path preserved", async () => {
    vi.stubEnv("API_ORIGIN", "https://streamsphere-api-mvel.onrender.com/");
    const rules = await config(PHASE_PRODUCTION_BUILD).rewrites!();
    expect(rules).toEqual([{ source: "/api/:path*", destination: "https://streamsphere-api-mvel.onrender.com/api/:path*" }]);
  });

  it("refuses a production build without API_ORIGIN instead of guessing", async () => {
    vi.stubEnv("API_ORIGIN", undefined as unknown as string);
    vi.stubEnv("NEXT_PUBLIC_API_URL", undefined as unknown as string);
    expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow(/API_ORIGIN must be set/);
    expect(() => config(PHASE_PRODUCTION_SERVER)).not.toThrow(); // `next start` reloads config without build env
  });
});
