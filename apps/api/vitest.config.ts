import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false, // files share one database and reseed it
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "file:./data/test.db",
      JWT_ACCESS_SECRET: "test-access-secret-0123456789",
      JWT_REFRESH_SECRET: "test-refresh-secret-0123456789",
      PLAYBACK_SIGNING_SECRET: "test-playback-secret-0123456789",
      INTERNAL_SERVICE_TOKEN: "test-internal-token-0123456789",
      MEDIA_SERVICE_URL: "http://127.0.0.1:9", // nothing listens: tests mock or exercise the failure path
      STORAGE_DIR: "./data/test-storage",
      REDIS_URL: "",
      SESSION_TTL_SEC: "300",
    },
    coverage: { provider: "v8", include: ["src/**/*.ts"], exclude: ["src/generated/**", "src/server.ts", "src/worker.ts"], reporter: ["text-summary", "json-summary"] },
  },
});
