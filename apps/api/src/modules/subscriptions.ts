import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma, lockUser, ci } from "../db";
import { audit } from "../audit";
import { AppError, notFound } from "../http/errors";
import { authenticate, h, idempotent, ok, pageMeta, paging, requireRole, validate } from "../http/middleware";
import { paymentProvider, PaymentProviderError } from "../integrations/payments";
import { email } from "../integrations/email";
import { activeEntitlement, explainAccess } from "./entitlements";

export const subscriptionRouter = Router();

subscriptionRouter.get("/plans", h(async (_req, res) => {
  ok(res, await prisma.plan.findMany({ where: { active: true }, orderBy: { tier: "asc" } }));
}));

subscriptionRouter.get("/me/subscription", authenticate(), h(async (req, res) => {
  const [subs, payments, ent] = await Promise.all([
    prisma.subscription.findMany({ where: { userId: req.user!.id }, include: { plan: true }, orderBy: { createdAt: "desc" } }),
    prisma.payment.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    activeEntitlement(req.user!.id),
  ]);
  const now = new Date();
  ok(res, { current: subs.find((s) => s.status === "ACTIVE" && s.currentPeriodEnd > now) ?? null, entitlement: ent, history: subs, payments });
}));

const checkoutSchema = z.object({
  planCode: z.string().min(1),
  paymentToken: z.enum(["tok_sandbox_success", "tok_sandbox_decline", "tok_sandbox_error"]).default("tok_sandbox_success"),
});

/** Sandbox checkout: charge -> (transaction) payment + subscription + entitlement, all or nothing. */
export async function checkout(userId: string, input: z.infer<typeof checkoutSchema>, idemKey: string = randomUUID()) {
  const plan = await prisma.plan.findFirst({ where: { code: input.planCode, active: true } });
  if (!plan) throw notFound("Plan");
  const current = await activeEntitlement(userId);
  if (current?.plan === plan.code) throw new AppError(409, "ALREADY_SUBSCRIBED", `You already have an active ${plan.name} subscription`);

  let charge;
  try {
    charge = await paymentProvider.charge({ amountCents: plan.priceCents, currency: plan.currency, token: input.paymentToken, idempotencyKey: idemKey });
  } catch (e) {
    if (e instanceof PaymentProviderError) throw new AppError(502, "PAYMENT_PROVIDER_UNAVAILABLE", "Payment provider is unavailable. You have not been charged; please retry.");
    throw e;
  }
  if (charge.status === "DECLINED") {
    await prisma.payment.create({ data: { userId, amountCents: plan.priceCents, currency: plan.currency, providerRef: charge.providerRef, status: "DECLINED" } });
    throw new AppError(402, "PAYMENT_DECLINED", "The sandbox payment was declined. Try tok_sandbox_success.");
  }
  const now = new Date();
  const end = new Date(now.getTime() + plan.intervalDays * 86400_000);
  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const previous = await tx.subscription.findMany({ where: { userId, status: "ACTIVE" } });
    if (previous.length) {
      await tx.subscription.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { status: "CANCELED", canceledAt: now } });
      await tx.entitlement.updateMany({ where: { subscriptionId: { in: previous.map((p) => p.id) }, revokedAt: null }, data: { revokedAt: now } });
    }
    const subscription = await tx.subscription.create({ data: { userId, planId: plan.id, status: "ACTIVE", currentPeriodStart: now, currentPeriodEnd: end } });
    const payment = await tx.payment.create({ data: { userId, subscriptionId: subscription.id, amountCents: plan.priceCents, currency: plan.currency, providerRef: charge.providerRef, status: "SUCCEEDED" } });
    const entitlement = await tx.entitlement.create({ data: { userId, subscriptionId: subscription.id, tier: plan.tier, maxDevices: plan.maxDevices, validFrom: now, validUntil: end } });
    return { subscription: { ...subscription, plan }, payment, entitlement, upgradedFrom: previous.map((p) => p.id) };
  });
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (user) await email.send(user.email, `Your ${plan.name} subscription is active`, `Sandbox receipt ${charge.providerRef}. No real payment was taken.`, userId);
  return result;
}

subscriptionRouter.post("/subscriptions/checkout", authenticate(), idempotent("subscriptions.checkout"), h(async (req, res) => {
  const result = await checkout(req.user!.id, validate(checkoutSchema, req.body), req.header("idempotency-key") ?? undefined);
  await audit(req, "SUBSCRIPTION_ACTIVATED", "Subscription", result.subscription.id, { plan: result.subscription.plan.code, sandbox: true });
  ok(res, result, undefined, 201);
}));

subscriptionRouter.post("/subscriptions/cancel", authenticate(), h(async (req, res) => {
  const now = new Date();
  const subs = await prisma.subscription.findMany({ where: { userId: req.user!.id, status: "ACTIVE" } });
  if (!subs.length) throw new AppError(409, "NO_ACTIVE_SUBSCRIPTION", "There is no active subscription to cancel");
  await prisma.$transaction([
    prisma.subscription.updateMany({ where: { id: { in: subs.map((s) => s.id) } }, data: { status: "CANCELED", canceledAt: now } }),
    prisma.entitlement.updateMany({ where: { subscriptionId: { in: subs.map((s) => s.id) }, revokedAt: null }, data: { revokedAt: now } }),
    prisma.playbackSession.updateMany({ where: { userId: req.user!.id, status: "ACTIVE" }, data: { status: "REVOKED", endedAt: now, endReason: "SUBSCRIPTION_CANCELED" } }),
  ]);
  await audit(req, "SUBSCRIPTION_CANCELED", "Subscription", subs[0].id);
  ok(res, { canceled: subs.length });
}));

/**
 * Repairs drift between subscriptions and entitlements (used by support and incident recovery):
 * - ACTIVE subscriptions whose period ended -> EXPIRED, entitlements revoked
 * - entitlements on non-active subscriptions -> revoked
 * - ACTIVE subscriptions with no live entitlement -> entitlement recreated
 */
export async function reconcileEntitlements(userId?: string) {
  const now = new Date();
  const scope = userId ? { userId } : {};
  return prisma.$transaction(async (tx) => {
    const lapsed = await tx.subscription.findMany({ where: { ...scope, status: "ACTIVE", currentPeriodEnd: { lte: now } } });
    await tx.subscription.updateMany({ where: { id: { in: lapsed.map((s) => s.id) } }, data: { status: "EXPIRED" } });
    const orphaned = await tx.entitlement.updateMany({ where: { ...scope, revokedAt: null, subscription: { status: { not: "ACTIVE" } } }, data: { revokedAt: now } });
    const missing = await tx.subscription.findMany({ where: { ...scope, status: "ACTIVE", currentPeriodEnd: { gt: now }, entitlements: { none: { revokedAt: null, validUntil: { gt: now } } } }, include: { plan: true } });
    for (const s of missing) {
      await tx.entitlement.create({ data: { userId: s.userId, subscriptionId: s.id, tier: s.plan.tier, maxDevices: s.plan.maxDevices, validFrom: now, validUntil: s.currentPeriodEnd } });
    }
    return { expiredSubscriptions: lapsed.length, revokedEntitlements: orphaned.count, recreatedEntitlements: missing.length };
  });
}

/** Read-only drift probe (used by incident diagnostics and the regression check). */
export async function entitlementDrift() {
  const now = new Date();
  const [lapsedActive, orphaned, missing] = await Promise.all([
    prisma.subscription.count({ where: { status: "ACTIVE", currentPeriodEnd: { lte: now } } }),
    prisma.entitlement.count({ where: { revokedAt: null, validUntil: { gt: now }, subscription: { status: { not: "ACTIVE" } } } }),
    prisma.subscription.count({ where: { status: "ACTIVE", currentPeriodEnd: { gt: now }, entitlements: { none: { revokedAt: null, validUntil: { gt: now } } } } }),
  ]);
  return { lapsedActive, orphaned, missing, total: lapsedActive + orphaned + missing };
}

// ---------------- Subscription support ----------------
export const supportRouter = Router();
supportRouter.use(authenticate(), requireRole("SUBSCRIPTION_SUPPORT"));

supportRouter.get("/users", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const q = String(req.query.q ?? "").trim();
  const where = q ? { OR: [{ email: ci(q) }, { name: ci(q) }] } : {};
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, select: { id: true, email: true, name: true, roleName: true, status: true, subscriptions: { orderBy: { createdAt: "desc" }, take: 1, include: { plan: true } } } }),
    prisma.user.count({ where }),
  ]);
  ok(res, users, pageMeta(page, pageSize, total));
}));

supportRouter.get("/users/:id", h(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, email: true, name: true, roleName: true, status: true, createdAt: true } });
  if (!user) throw notFound("User");
  const [access, payments, recentSessions] = await Promise.all([
    explainAccess(user.id, typeof req.query.contentId === "string" ? req.query.contentId : undefined),
    prisma.payment.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.playbackSession.findMany({ where: { userId: user.id }, orderBy: { startedAt: "desc" }, take: 20, include: { device: true, content: { select: { title: true } } } }),
  ]);
  await audit(req, "SUPPORT_VIEWED_ACCOUNT", "User", user.id);
  ok(res, { user, access, payments, recentSessions: recentSessions.map((s) => ({ ...s, tokenJti: undefined })) });
}));

supportRouter.post("/users/:id/reconcile", h(async (req, res) => {
  const r = await reconcileEntitlements(req.params.id);
  await audit(req, "ENTITLEMENTS_RECONCILED", "User", req.params.id, r);
  ok(res, r);
}));
