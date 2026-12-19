import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, freshDb, login, prisma, userId } from "./helpers";

beforeAll(freshDb);

describe("authorization boundaries (RBAC + resource level)", () => {
  it("anonymous requests to protected routes get 401", async () => {
    for (const path of ["/api/v1/me/watchlist", "/api/v1/admin/users", "/api/v1/studio/content", "/api/v1/media/jobs", "/api/v1/support/users"]) {
      expect((await api().get(path)).status, path).toBe(401);
    }
  });

  it("role matrix is enforced on the backend", async () => {
    const matrix: [string, string, number][] = [
      ["viewer01@streamsphere.test", "/api/v1/admin/analytics", 403],
      ["viewer01@streamsphere.test", "/api/v1/studio/content", 403],
      ["editor@streamsphere.test", "/api/v1/studio/content", 200],
      ["editor@streamsphere.test", "/api/v1/admin/users", 403],
      ["editor@streamsphere.test", "/api/v1/support/users", 403],
      ["support@streamsphere.test", "/api/v1/support/users", 200],
      ["support@streamsphere.test", "/api/v1/studio/content", 403],
      ["mediaops@streamsphere.test", "/api/v1/media/jobs", 200],
      ["mediaops@streamsphere.test", "/api/v1/incidents", 200],
      ["mediaops@streamsphere.test", "/api/v1/admin/audit-logs", 403],
      ["admin@streamsphere.test", "/api/v1/admin/audit-logs", 200],
      ["admin@streamsphere.test", "/api/v1/studio/content", 200],
    ];
    for (const [email, path, status] of matrix) {
      expect((await api().get(path).set(auth(await login(email)))).status, `${email} ${path}`).toBe(status);
    }
  });

  it("users cannot read or modify another user's playlist", async () => {
    const owner = await login("viewer01@streamsphere.test");
    const other = await login("viewer02@streamsphere.test");
    const list = (await api().get("/api/v1/me/playlists").set(auth(owner))).body.data[0];
    expect((await api().get(`/api/v1/me/playlists/${list.id}`).set(auth(other))).status).toBe(403);
    expect((await api().delete(`/api/v1/me/playlists/${list.id}`).set(auth(other))).status).toBe(403);
    expect((await api().get(`/api/v1/me/playlists/${list.id}`).set(auth(owner))).status).toBe(200);
  });

  it("draft content is hidden from viewers but visible to editors", async () => {
    expect((await api().get("/api/v1/catalog/untitled-heist-project")).status).toBe(404);
    expect((await api().get("/api/v1/catalog/untitled-heist-project").set(auth(await login("viewer01@streamsphere.test")))).status).toBe(404);
    expect((await api().get("/api/v1/catalog/untitled-heist-project").set(auth(await login("editor@streamsphere.test")))).status).toBe(200);
  });

  it("viewers cannot revoke someone else's playback session; support can", async () => {
    const s = await prisma.playbackSession.findFirstOrThrow({ where: { user: { email: "viewer03@streamsphere.test" } } });
    expect((await api().post(`/api/v1/playback/sessions/${s.id}/revoke`).set(auth(await login("viewer04@streamsphere.test")))).status).toBe(403);
    expect((await api().post(`/api/v1/playback/sessions/${s.id}/revoke`).set(auth(await login("support@streamsphere.test")))).status).toBe(200);
  });

  it("admins cannot change their own role; role changes revoke the target's tokens", async () => {
    const admin = await login("admin@streamsphere.test");
    expect((await api().patch(`/api/v1/admin/users/${await userId("admin@streamsphere.test")}`).set(auth(admin)).send({ role: "VIEWER" })).status).toBe(422);
    const r = await api().post("/api/v1/auth/login").send({ email: "viewer10@streamsphere.test", password: "Demo@12345" });
    const upd = await api().patch(`/api/v1/admin/users/${await userId("viewer10@streamsphere.test")}`).set(auth(admin)).send({ status: "SUSPENDED" });
    expect(upd.status).toBe(200);
    expect((await api().post("/api/v1/auth/refresh").send({ refreshToken: r.body.data.refreshToken })).status).toBe(401);
    expect((await api().post("/api/v1/auth/login").send({ email: "viewer10@streamsphere.test", password: "Demo@12345" })).body.error.code).toBe("ACCOUNT_SUSPENDED");
    expect(await prisma.auditLog.count({ where: { action: "USER_UPDATED", entityId: await userId("viewer10@streamsphere.test") } })).toBe(1);
  });

  it("unknown routes and invalid ids return safe standardized errors", async () => {
    const r = await api().get("/api/v1/does-not-exist");
    expect(r.status).toBe(404);
    expect(r.body).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
    const bad = await api().get("/api/v1/catalog?type=PODCAST");
    expect(bad.status).toBe(400);
  });
});
