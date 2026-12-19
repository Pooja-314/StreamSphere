import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { config } from "./config";
import { logger } from "./logger";
import { errorHandler, ok, requestId, h } from "./http/middleware";
import { authRouter } from "./modules/auth";
import { catalogRouter, studioRouter } from "./modules/catalog";
import { mediaRouter } from "./modules/media";
import { playbackRouter } from "./modules/playback";
import { streamRouter } from "./modules/stream";
import { libraryRouter } from "./modules/library";
import { subscriptionRouter, supportRouter } from "./modules/subscriptions";
import { recommendationRouter } from "./modules/recommendations";
import { adminRouter, healthReport } from "./modules/admin";
import { incidentRouter } from "./modules/incidents";

// apps/api/openapi.yaml, found from both src/ (tsx) and dist/src/ (compiled)
const specPath = [path.join(__dirname, "..", "openapi.yaml"), path.join(__dirname, "..", "..", "openapi.yaml")].find((p) => fs.existsSync(p))!;
export const openapi = YAML.parse(fs.readFileSync(specPath, "utf8"));

const metrics = { requests: 0, byStatus: {} as Record<string, number>, totalMs: 0 };

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // behind Render / reverse proxy for correct client IPs in rate limiting
  app.disable("x-powered-by");
  app.use(requestId);
  app.use(pinoHttp({
    logger,
    genReqId: (req) => (req as express.Request).id,
    autoLogging: { ignore: (req) => req.url === "/health" },
    serializers: { req: (r) => ({ id: r.id, method: r.method, url: r.url?.split("?")[0] }), res: (r) => ({ statusCode: r.statusCode }) },
  }));
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  const origins = config.CORS_ORIGINS.split(",").map((s) => s.trim());
  app.use(cors({ origin: origins, credentials: true, exposedHeaders: ["x-request-id", "idempotent-replay"] }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on("finish", () => {
      metrics.requests++;
      metrics.totalMs += Date.now() - t0;
      const k = `${String(res.statusCode)[0]}xx`;
      metrics.byStatus[k] = (metrics.byStatus[k] ?? 0) + 1;
    });
    next();
  });
  app.use("/api/", rateLimit({ windowMs: 60_000, limit: config.NODE_ENV === "test" ? 100_000 : 600, standardHeaders: true, legacyHeaders: false }));

  app.get("/health", (_req, res) => res.json({ status: "ok", uptimeSec: Math.round(process.uptime()) }));
  app.get("/ready", h(async (_req, res) => {
    const r = await healthReport();
    res.status(r.status === "down" ? 503 : 200).json(r);
  }));
  app.get("/metrics", (_req, res) => {
    res.type("text/plain").send([
      `streamsphere_http_requests_total ${metrics.requests}`,
      ...Object.entries(metrics.byStatus).map(([k, v]) => `streamsphere_http_responses_total{class="${k}"} ${v}`),
      `streamsphere_http_request_duration_ms_avg ${metrics.requests ? (metrics.totalMs / metrics.requests).toFixed(1) : 0}`,
    ].join("\n") + "\n");
  });
  app.get("/api/openapi.json", (_req, res) => res.json(openapi));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: "StreamSphere API" }));

  const v1 = express.Router();
  v1.use("/auth", authRouter);
  v1.use("/", catalogRouter);
  v1.use("/", subscriptionRouter);
  v1.use("/studio", studioRouter);
  v1.use("/media", mediaRouter);
  v1.use("/playback", playbackRouter);
  v1.use("/me", libraryRouter);
  v1.use("/me", recommendationRouter);
  v1.use("/support", supportRouter);
  v1.use("/admin", adminRouter);
  v1.use("/incidents", incidentRouter);
  v1.get("/", (_req, res) => ok(res, { name: "StreamSphere API", version: "v1", docs: "/api/docs" }));
  app.use("/api/v1", v1);
  app.use("/api/v1", streamRouter); // /api/v1/stream/:sid (signed URL, no bearer)
  app.use("/", streamRouter); // /internal/storage/* (signed, service-to-service)

  app.use((req, res) => res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.path} not found` }, requestId: req.id }));
  app.use(errorHandler);
  return app;
}
