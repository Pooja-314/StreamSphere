import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { api, auth, freshDb, login, prisma, tier1Content, userId } from "./helpers";

beforeAll(freshDb);
afterEach(() => vi.restoreAllMocks());

describe("subscription sandbox checkout", () => {
  it("lists plans publicly", async () => {
    const r = await api().get("/api/v1/plans");
    expect(r.body.data.map((p: { code: string }) => p.code)).toEqual(["BASIC", "STANDARD", "PREMIUM"]);
  });

  it("activates a subscription and entitlement atomically, then playback is allowed", async () => {
    const t = await login("viewer12@streamsphere.test"); // never subscribed
    const r = await api().post("/api/v1/subscriptions/checkout").set(auth(t)).send({ planCode: "STANDARD", paymentToken: "tok_sandbox_success" });
    expect(r.status).toBe(201);
    expect(r.body.data.payment).toMatchObject({ status: "SUCCEEDED", provider: "sandbox" });
    expect(r.body.data.entitlement).toMatchObject({ tier: 2, maxDevices: 2 });
    const play = await api().post("/api/v1/playback/authorize").set(auth(t)).send({ contentId: await tier1Content(), deviceFingerprint: "fresh-device-1" });
    expect(play.status).toBe(201);
    expect(await prisma.notification.count({ where: { to: "viewer12@streamsphere.test", subject: { contains: "Standard" } } })).toBe(1);
  });

  it("prevents subscribing twice to the same plan", async () => {
    const r = await api().post("/api/v1/subscriptions/checkout").set(auth(await login("viewer12@streamsphere.test"))).send({ planCode: "STANDARD" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("ALREADY_SUBSCRIBED");
  });

  it("upgrading cancels the previous subscription and revokes its entitlement", async () => {
    const t = await login("viewer12@streamsphere.test");
    const r = await api().post("/api/v1/subscriptions/checkout").set(auth(t)).send({ planCode: "PREMIUM" });
    expect(r.status).toBe(201);
    expect(r.body.data.upgradedFrom).toHaveLength(1);
    const uid = await userId("viewer12@streamsphere.test");
    expect(await prisma.subscription.count({ where: { userId: uid, status: "ACTIVE" } })).toBe(1);
    expect(await prisma.entitlement.count({ where: { userId: uid, revokedAt: null } })).toBe(1);
  });

  it("declined payments create no subscription", async () => {
    const t = await login("viewer09@streamsphere.test");
    const before = await prisma.subscription.count();
    const r = await api().post("/api/v1/subscriptions/checkout").set(auth(t)).send({ planCode: "BASIC", paymentToken: "tok_sandbox_decline" });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe("PAYMENT_DECLINED");
    expect(await prisma.subscription.count()).toBe(before);
    expect(await prisma.payment.count({ where: { status: "DECLINED" } })).toBe(1);
  });

  it("a payment-provider outage fails safely (failed external integration)", async () => {
    const t = await login("viewer09@streamsphere.test");
    const r = await api().post("/api/v1/subscriptions/checkout").set(auth(t)).send({ planCode: "BASIC", paymentToken: "tok_sandbox_error" });
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe("PAYMENT_PROVIDER_UNAVAILABLE");
  });

  it("retrying checkout with the same Idempotency-Key does not charge twice", async () => {
    const t = await login("viewer10@streamsphere.test");
    const send = () => api().post("/api/v1/subscriptions/checkout").set(auth(t)).set("Idempotency-Key", "checkout-retry-0001").send({ planCode: "BASIC" });
    const a = await send();
    const b = await send();
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.data.payment.id).toBe(a.body.data.payment.id);
    expect(await prisma.payment.count({ where: { userId: await userId("viewer10@streamsphere.test"), status: "SUCCEEDED" } })).toBe(2); // seed payment + this one
  });

  it("support can inspect entitlement reasoning for a user", async () => {
    const t = await login("support@streamsphere.test");
    const r = await api().get(`/api/v1/support/users/${await userId("viewer09@streamsphere.test")}`).set(auth(t));
    expect(r.status).toBe(200);
    expect(r.body.data.access.allowed).toBe(false);
    expect(r.body.data.access.checks[0]).toMatchObject({ check: "Has active entitlement", pass: false });
  });
});
