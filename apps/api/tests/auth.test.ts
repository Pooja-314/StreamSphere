import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, freshDb, login, prisma } from "./helpers";

beforeAll(freshDb);

describe("authentication", () => {
  it("registers a viewer, hashes the password and returns tokens", async () => {
    const r = await api().post("/api/v1/auth/register").send({ email: "New.User@Example.test", password: "Passw0rd!", name: "New User" });
    expect(r.status).toBe(201);
    expect(r.body.data.user).toMatchObject({ email: "new.user@example.test", role: "VIEWER" });
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "new.user@example.test" } });
    expect(u.passwordHash).not.toContain("Passw0rd");
    expect(r.headers["set-cookie"]?.[0]).toMatch(/ss_refresh=.*HttpOnly/);
  });

  it("rejects duplicate email and invalid payloads with standard errors", async () => {
    const dup = await api().post("/api/v1/auth/register").send({ email: "new.user@example.test", password: "Passw0rd!", name: "x" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("EMAIL_TAKEN");
    const bad = await api().post("/api/v1/auth/register").send({ email: "not-an-email", password: "short", name: "" });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    expect(bad.body.requestId).toBeTruthy();
  });

  it("returns 400 for malformed JSON without leaking internals", async () => {
    const r = await api().post("/api/v1/auth/login").set("content-type", "application/json").send("{bad json");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("MALFORMED_JSON");
    expect(JSON.stringify(r.body)).not.toMatch(/stack|at Object/);
  });

  it("uses one error for unknown email and wrong password", async () => {
    const a = await api().post("/api/v1/auth/login").send({ email: "viewer01@streamsphere.test", password: "Wrong123" });
    const b = await api().post("/api/v1/auth/login").send({ email: "nobody@streamsphere.test", password: "Wrong123" });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body.error.code).toBe(b.body.error.code);
  });

  it("rotates refresh tokens and detects reuse", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "viewer02@streamsphere.test", password: "Demo@12345" });
    const first = r.body.data.refreshToken;
    const rotated = await api().post("/api/v1/auth/refresh").send({ refreshToken: first });
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.refreshToken).not.toBe(first);
    const reuse = await api().post("/api/v1/auth/refresh").send({ refreshToken: first });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe("REFRESH_TOKEN_REUSED");
    // the whole family is revoked, so the newer token is dead too
    const after = await api().post("/api/v1/auth/refresh").send({ refreshToken: rotated.body.data.refreshToken });
    expect(after.status).toBe(401);
  });

  it("rejects an expired refresh token", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "viewer03@streamsphere.test", password: "Demo@12345" });
    await prisma.refreshToken.updateMany({ where: { user: { email: "viewer03@streamsphere.test" } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await api().post("/api/v1/auth/refresh").send({ refreshToken: r.body.data.refreshToken });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("REFRESH_TOKEN_EXPIRED");
  });

  it("revokes refresh token on logout and rejects tampered access tokens", async () => {
    const r = await api().post("/api/v1/auth/login").send({ email: "viewer04@streamsphere.test", password: "Demo@12345" });
    await api().post("/api/v1/auth/logout").send({ refreshToken: r.body.data.refreshToken }).expect(200);
    expect((await api().post("/api/v1/auth/refresh").send({ refreshToken: r.body.data.refreshToken })).status).toBe(401);
    const t = r.body.data.accessToken as string;
    const tampered = t.slice(0, -3) + (t.endsWith("a") ? "bbb" : "aaa");
    expect((await api().get("/api/v1/auth/me").set(auth(tampered))).body.error.code).toBe("TOKEN_INVALID");
  });

  it("returns the current user profile", async () => {
    const r = await api().get("/api/v1/auth/me").set(auth(await login("viewer01@streamsphere.test")));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ email: "viewer01@streamsphere.test", role: "VIEWER" });
    expect(r.body.data.passwordHash).toBeUndefined();
  });
});
