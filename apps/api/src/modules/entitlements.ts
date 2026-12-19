import { prisma, type Db } from "../db";

/** Single source of truth for "may this user stream right now?" — evaluated live, never cached in tokens. */
export async function activeEntitlement(userId: string, db: Db = prisma, now = new Date()) {
  const e = await db.entitlement.findFirst({
    where: {
      userId, revokedAt: null, validFrom: { lte: now }, validUntil: { gt: now },
      subscription: { status: "ACTIVE", currentPeriodEnd: { gt: now } },
    },
    orderBy: { tier: "desc" },
    include: { subscription: { include: { plan: true } } },
  });
  return e ? { id: e.id, tier: e.tier, maxDevices: e.maxDevices, subscriptionId: e.subscriptionId, plan: e.subscription.plan.code, validUntil: e.validUntil } : null;
}

/** Support/troubleshooting view: explains *why* playback would be allowed or denied. */
export async function explainAccess(userId: string, contentId?: string) {
  const now = new Date();
  const [subs, ents, ent, content, sessions] = await Promise.all([
    prisma.subscription.findMany({ where: { userId }, include: { plan: true }, orderBy: { createdAt: "desc" } }),
    prisma.entitlement.findMany({ where: { userId }, orderBy: { validUntil: "desc" } }),
    activeEntitlement(userId),
    contentId ? prisma.content.findUnique({ where: { id: contentId } }) : null,
    prisma.playbackSession.findMany({ where: { userId, status: "ACTIVE", expiresAt: { gt: now } }, include: { device: true } }),
  ]);
  const checks = [
    { check: "Has active entitlement", pass: !!ent, detail: ent ? `${ent.plan} until ${ent.validUntil.toISOString()}` : "No valid entitlement (subscription missing, expired or canceled)" },
    ...(content ? [
      { check: "Content is published", pass: content.status === "PUBLISHED", detail: content.status },
      { check: "Plan tier covers content", pass: !!ent && ent.tier >= content.requiredTier, detail: `requires tier ${content.requiredTier}, user tier ${ent?.tier ?? 0}` },
    ] : []),
    { check: "Device slots available", pass: !ent || sessions.length < ent.maxDevices, detail: `${sessions.length}/${ent?.maxDevices ?? 0} active sessions` },
  ];
  return { allowed: checks.every((c) => c.pass), checks, subscriptions: subs, entitlements: ents, activeSessions: sessions };
}
