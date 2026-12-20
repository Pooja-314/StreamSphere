import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

// All /api/* calls are proxied to the Express API so the refresh-token cookie stays first-party
// (also on hosts where web and API live on different public-suffix domains, e.g. *.onrender.com).
// The rewrite is baked in at build time, so a production build must name its API explicitly:
// a guessed default once sent /api traffic (including logins) to another app.
export default function config(phase: string): NextConfig {
  const configured = process.env.API_ORIGIN ?? process.env.NEXT_PUBLIC_API_URL;
  if (!configured && phase === PHASE_PRODUCTION_BUILD) throw new Error("API_ORIGIN must be set for production builds (e.g. https://<api>.onrender.com)");
  const API_ORIGIN = (configured ?? "http://localhost:4000").replace(/\/+$/, "");
  return {
    output: "standalone",
    poweredByHeader: false,
    async rewrites() {
      return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
    },
    async headers() {
      return [{ source: "/(.*)", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
      ] }];
    },
  };
}
