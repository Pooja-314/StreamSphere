import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  PLAYBACK_SIGNING_SECRET: z.string().min(16),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_SEC: z.coerce.number().default(60 * 60 * 24 * 7),
  PLAYBACK_TOKEN_TTL_SEC: z.coerce.number().default(120),
  STREAM_URL_TTL_SEC: z.coerce.number().default(600),
  SESSION_TTL_SEC: z.coerce.number().default(300),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  PUBLIC_API_URL: z.string().default("http://localhost:4000"),
  API_INTERNAL_URL: z.string().optional(), // how the media service reaches this API (defaults to PUBLIC_API_URL)
  MEDIA_SERVICE_URL: z.string().default("http://localhost:8000"),
  MEDIA_SERVICE_TIMEOUT_MS: z.coerce.number().default(20000),
  INTERNAL_SERVICE_TOKEN: z.string().min(16),
  STORAGE_DIR: z.string().default("./storage"),
  MAX_UPLOAD_MB: z.coerce.number().default(200),
  RUN_WORKER_IN_PROCESS: z.string().default("auto"), // auto | true | false
  SEED_ON_START: z.string().default("false"),
  LOG_LEVEL: z.string().default("info"),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(30), // login/register attempts per IP per 15 min
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast at boot; never start with a half-configured security setup.
  console.error("Invalid environment configuration", parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = parsed.data;
export const isSqlite = config.DATABASE_URL.startsWith("file:");
