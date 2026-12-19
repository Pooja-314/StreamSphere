import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response, RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { config } from "../config";
import { logger } from "../logger";
import { prisma, json } from "../db";
import type { RoleName } from "../domain/constants";
import { AppError, forbidden, unauthorized } from "./errors";

export interface AuthUser { id: string; role: RoleName; email: string }
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { id: string; user?: AuthUser } }
}

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header("x-request-id");
  req.id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader("x-request-id", req.id);
  next();
};

export const ok = (res: Response, data: unknown, meta?: Record<string, unknown>, status = 200) =>
  res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });

/** Wraps async handlers so rejections reach the error handler (Express 4). */
export const h = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res, next).catch(next); };

export function validate<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data);
}

export const authenticate = (required = true): RequestHandler => (req, _res, next) => {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) return required ? next(unauthorized()) : next();
  try {
    const p = jwt.verify(header.slice(7), config.JWT_ACCESS_SECRET, { algorithms: ["HS256"], audience: "api" }) as jwt.JwtPayload;
    req.user = { id: p.sub!, role: p.role, email: p.email };
    next();
  } catch {
    next(new AppError(401, "TOKEN_INVALID", "Access token is invalid or expired"));
  }
};

export const requireRole = (...roles: RoleName[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== "ADMIN" && !roles.includes(req.user.role)) return next(forbidden());
  next();
};

/**
 * Idempotency-Key support for unsafe POSTs: the first response is stored and replayed for retries
 * with the same key, so a double-click or network retry cannot create two sessions or two charges.
 */
export const idempotent = (route: string): RequestHandler => h(async (req, res, next) => {
  const key = req.header("idempotency-key");
  if (!key || !req.user) return next();
  if (!/^[\w-]{8,100}$/.test(key)) throw new AppError(400, "VALIDATION_ERROR", "Invalid Idempotency-Key header");
  const where = { key_userId_route: { key, userId: req.user.id, route } };
  const existing = await prisma.idempotencyRecord.findUnique({ where });
  if (existing) {
    res.setHeader("idempotent-replay", "true");
    return res.status(existing.statusCode).json(json.parse(existing.response));
  }
  const send = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 500) {
      prisma.idempotencyRecord
        .create({ data: { key, userId: req.user!.id, route, statusCode: res.statusCode, response: JSON.stringify(body) } })
        .catch(() => undefined); // a concurrent duplicate already stored it
    }
    return send(body);
  };
  next();
});

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ success: false, error: { code: "VALIDATION_ERROR", message: "Request validation failed", details: err.flatten() }, requestId: req.id });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message, details: err.details }, requestId: req.id });
  }
  const e = err as { type?: string; code?: string; status?: number };
  if (e?.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, error: { code: "MALFORMED_JSON", message: "Malformed JSON body" }, requestId: req.id });
  }
  if (e?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ success: false, error: { code: "FILE_TOO_LARGE", message: "Upload exceeds size limit" }, requestId: req.id });
  }
  if (e?.code === "P2002") {
    return res.status(409).json({ success: false, error: { code: "DUPLICATE", message: "Resource already exists" }, requestId: req.id });
  }
  if (e?.code === "P2025") {
    return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Resource not found" }, requestId: req.id });
  }
  logger.error({ err, requestId: req.id }, "unhandled error");
  res.status(500).json({ success: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong" }, requestId: req.id });
}

export function paging(q: Record<string, unknown>) {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 20));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}
export const pageMeta = (page: number, pageSize: number, total: number) => ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
