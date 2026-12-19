import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "node_modules/**", "playwright-report/**", "test-results/**", "next-env.d.ts"] },
  ...nextVitals,
  ...nextTs,
  // Posters come from arbitrary public URLs; plain <img> avoids an image-optimisation allowlist.
  { rules: { "@next/next/no-img-element": "off" } },
];
export default config;
