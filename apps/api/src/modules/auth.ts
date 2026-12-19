import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config";
import { prisma } from "../db";
import { audit } from "../audit";
import { AppError, notFound } from "../http/errors";
import { authenticate, h, ok, validate } from "../http/middleware";
import { email } from "../integrations/email";
import type { RoleName } from "../domain/constants";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const password = z.string().min(8).max(128).regex(/[A-Za-z]/, "must contain a letter").regex(/\d/, "must contain a digit");
const registerSchema = z.object({ email: z.string().email().max(254).transform((e) => e.toLowerCase()), password, name: z.string().trim().min(1).max(80) });
const loginSchema = z.object({ email: z.string().email().transform((e) => e.toLowerCase()), password: z.string().min(1).max(128) });
const COOKIE = "ss_refresh";

export function signAccess(u: { id: string; roleName: string; email: string }) {
  return jwt.sign({ role: u.roleName as RoleName, email: u.email }, config.JWT_ACCESS_SECRET, { subject: u.id, audience: "api", expiresIn: config.ACCESS_TOKEN_TTL_SEC, algorithm: "HS256" });
}

async function issueRefresh(userId: string, familyId: string = randomUUID()) {
  const raw = randomBytes(48).toString("base64url");
  const rec = await prisma.refreshToken.create({ data: { userId, familyId, tokenHash: sha(raw), expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_SEC * 1000) } });
  return { raw, rec };
}

async function session(res: Response, user: { id: string; roleName: string; email: string; name: string }, familyId?: string) {
  const { raw } = await issueRefresh(user.id, familyId);
  res.cookie(COOKIE, raw, { httpOnly: true, secure: config.NODE_ENV === "production", sameSite: "lax", path: "/api/v1/auth", maxAge: config.REFRESH_TOKEN_TTL_SEC * 1000 });
  return { accessToken: signAccess(user), refreshToken: raw, expiresIn: config.ACCESS_TOKEN_TTL_SEC, user: { id: user.id, email: user.email, name: user.name, role: user.roleName } };
}

/** Rotation with reuse detection: presenting an already-rotated token revokes the whole token family. */
export async function rotateRefresh(raw: string) {
  const rec = await prisma.refreshToken.findUnique({ where: { tokenHash: sha(raw) }, include: { user: true } });
  if (!rec) throw new AppError(401, "REFRESH_TOKEN_INVALID", "Refresh token is invalid");
  if (rec.revokedAt) {
    await prisma.refreshToken.updateMany({ where: { familyId: rec.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(null, "REFRESH_TOKEN_REUSE_DETECTED", "User", rec.userId, { familyId: rec.familyId });
    throw new AppError(401, "REFRESH_TOKEN_REUSED", "Refresh token was already used; all sessions in this family were revoked");
  }
  if (rec.expiresAt <= new Date()) throw new AppError(401, "REFRESH_TOKEN_EXPIRED", "Refresh token has expired; please sign in again");
  if (rec.user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is suspended");
  const claimed = await prisma.refreshToken.updateMany({ where: { id: rec.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (claimed.count === 0) throw new AppError(401, "REFRESH_TOKEN_REUSED", "Refresh token was already used");
  return rec;
}

export const authRouter = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.NODE_ENV === "test" ? 10_000 : config.AUTH_RATE_LIMIT, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many attempts, try again later" } } });

authRouter.post("/register", limiter, h(async (req, res) => {
  const body = validate(registerSchema, req.body);
  const user = await prisma.user.create({
    data: { email: body.email, name: body.name, passwordHash: await bcrypt.hash(body.password, 12), profiles: { create: { displayName: body.name } } },
  }).catch((e) => {
    if (e.code === "P2002") throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
    throw e;
  });
  await audit(req, "USER_REGISTERED", "User", user.id);
  await email.send(user.email, "Welcome to StreamSphere", `Hi ${user.name}, your account is ready. Pick a plan to start watching.`, user.id);
  ok(res, await session(res, user), undefined, 201);
}));

authRouter.post("/login", limiter, h(async (req, res) => {
  const body = validate(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  // Same error for unknown email and wrong password (no account enumeration).
  if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  if (user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is suspended");
  await audit({ ...req, user: { id: user.id, role: user.roleName as RoleName, email: user.email } } as typeof req, "USER_LOGIN", "User", user.id);
  ok(res, await session(res, user));
}));

authRouter.post("/refresh", h(async (req, res) => {
  const raw = req.cookies?.[COOKIE] ?? req.body?.refreshToken;
  if (!raw || typeof raw !== "string") throw new AppError(401, "REFRESH_TOKEN_MISSING", "No refresh token provided");
  const rec = await rotateRefresh(raw);
  ok(res, await session(res, rec.user, rec.familyId));
}));

authRouter.post("/logout", h(async (req, res) => {
  const raw = req.cookies?.[COOKIE] ?? req.body?.refreshToken;
  if (typeof raw === "string") await prisma.refreshToken.updateMany({ where: { tokenHash: sha(raw), revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(COOKIE, { path: "/api/v1/auth" });
  ok(res, { loggedOut: true });
}));

authRouter.post("/logout-all", authenticate(), h(async (req, res) => {
  const r = await prisma.refreshToken.updateMany({ where: { userId: req.user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await prisma.playbackSession.updateMany({ where: { userId: req.user!.id, status: "ACTIVE" }, data: { status: "REVOKED", endedAt: new Date(), endReason: "LOGOUT_ALL" } });
  res.clearCookie(COOKIE, { path: "/api/v1/auth" });
  ok(res, { revokedTokens: r.count });
}));

authRouter.get("/me", authenticate(), h(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, email: true, name: true, roleName: true, status: true, createdAt: true, profiles: true } });
  if (!user) throw notFound("User");
  ok(res, { ...user, role: user.roleName });
}));

authRouter.patch("/me", authenticate(), h(async (req, res) => {
  const body = validate(z.object({ name: z.string().trim().min(1).max(80).optional(), maturityRating: z.enum(["G", "PG", "PG-13", "R", "TV-MA"]).optional(), language: z.string().min(2).max(8).optional() }), req.body);
  const user = await prisma.user.update({ where: { id: req.user!.id }, data: { ...(body.name ? { name: body.name } : {}) }, include: { profiles: true } });
  if (user.profiles[0] && (body.maturityRating || body.language || body.name)) {
    await prisma.profile.update({ where: { id: user.profiles[0].id }, data: { ...(body.name ? { displayName: body.name } : {}), ...(body.maturityRating ? { maturityRating: body.maturityRating } : {}), ...(body.language ? { language: body.language } : {}) } });
  }
  ok(res, { updated: true });
}));

authRouter.post("/change-password", authenticate(), h(async (req, res) => {
  const body = validate(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) throw new AppError(400, "INVALID_CREDENTIALS", "Current password is incorrect");
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(body.newPassword, 12) } });
  await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, "PASSWORD_CHANGED", "User", user.id);
  ok(res, { changed: true });
}));
