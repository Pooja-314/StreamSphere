import { expect, test, type Page } from "@playwright/test";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo@12345");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("Workflow A/F: viewer browses, plays with entitlement check, progress is saved", async ({ page }) => {
  await signIn(page, "viewer01@streamsphere.test");
  await expect(page.getByRole("heading", { name: "Trending now" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Continue watching" })).toBeVisible();
  await page.goto("/title/the-quiet-harbor");
  await expect(page.getByRole("heading", { name: "The Quiet Harbor" })).toBeVisible();
  await page.getByRole("link", { name: /Play|Resume/ }).click();
  const video = page.locator("video");
  await expect(video).toHaveAttribute("src", /\/api\/v1\/stream\/.+sig=/);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20_000 }).toBeGreaterThan(0);
  // Autoplay with sound may be blocked: start muted, seek, then pause (pause triggers a heartbeat).
  await video.evaluate(async (v: HTMLVideoElement) => { v.muted = true; await v.play(); v.currentTime = 7; await new Promise((r) => setTimeout(r, 300)); v.pause(); });
  await page.waitForTimeout(1500);
  const login = await page.request.post("/api/v1/auth/login", { data: { email: "viewer01@streamsphere.test", password: "Demo@12345" } });
  const token = (await login.json()).data.accessToken;
  const history = await (await page.request.get("/api/v1/me/history?pageSize=50", { headers: { authorization: `Bearer ${token}` } })).json();
  const saved = history.data.find((h: { content: { slug: string } }) => h.content.slug === "the-quiet-harbor");
  expect(saved.positionSec).toBeGreaterThanOrEqual(6); // synchronised by the heartbeat
});

test("Expired subscriber is blocked by the backend and offered plans", async ({ page }) => {
  await signIn(page, "viewer09@streamsphere.test");
  await page.waitForURL("**/browse");
  await page.goto("/watch/the-quiet-harbor");
  await expect(page.getByText("Subscription needed")).toBeVisible();
  await expect(page.getByText("SUBSCRIPTION_EXPIRED")).toBeVisible();
  await expect(page.getByRole("link", { name: "View plans" })).toBeVisible();
});

test("Workflow B: new viewer subscribes via sandbox checkout", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Name").fill("E2E Viewer");
  await page.getByLabel("Email").fill(`e2e-${Date.now()}@example.test`);
  await page.getByLabel("Password").fill("Passw0rd!");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/plans");
  await page.getByRole("button", { name: "Choose Standard" }).click();
  await page.getByRole("button", { name: "Confirm sandbox payment" }).click();
  await expect(page.getByText(/Standard is active/)).toBeVisible();
});

test("Workflow E: playlist create, add, view", async ({ page }) => {
  await signIn(page, "viewer02@streamsphere.test");
  await page.waitForURL("**/browse");
  await page.goto("/playlists");
  const name = `E2E list ${Date.now() % 10000}`;
  await page.getByLabel("Playlist name").fill(name);
  await page.getByRole("button", { name: "Create" }).click();
  await page.goto("/title/neon-horizon");
  await page.getByLabel("Add to playlist").selectOption({ label: name });
  await expect(page.getByText("Added to playlist")).toBeVisible();
  await page.goto("/playlists");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("link", { name: /Neon Horizon/ })).toBeVisible();
});

test("RBAC: a viewer cannot open the admin area", async ({ page }) => {
  await signIn(page, "viewer03@streamsphere.test");
  await page.waitForURL("**/browse");
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
});

test("Workflow I: admin simulates, recovers and resolves an incident", async ({ page }) => {
  await signIn(page, "admin@streamsphere.test");
  await page.waitForURL("**/admin");
  await page.goto("/admin/incidents");
  await page.getByRole("button", { name: /Entitlement mismatch/ }).click();
  await expect(page.getByText("Fault injected and incident opened")).toBeVisible();
  await page.getByRole("button", { name: "1 · Investigate" }).click();
  await page.getByRole("button", { name: "2 · Run recovery" }).click();
  await expect(page.getByText(/Recovery executed/)).toBeVisible();
  await page.getByLabel(/Resolution notes/).fill("Reconciled entitlements via playbook.");
  await page.getByRole("button", { name: "Verify & resolve" }).click();
  await expect(page.getByText("Regression check passed — incident resolved.")).toBeVisible();
});

test("Proxy: /api via the web origin matches the API directly (GET) and carries auth cookies (POST)", async ({ page, request }) => {
  const api = process.env.E2E_API_URL ?? "http://localhost:4000";
  const viaWeb = await request.get("/api/v1/plans");
  const direct = await request.get(`${api}/api/v1/plans`);
  expect(viaWeb.status()).toBe(200);
  expect(await viaWeb.json()).toEqual(await direct.json());
  const login = await page.request.post("/api/v1/auth/login", { data: { email: "viewer01@streamsphere.test", password: "Demo@12345" } });
  expect(login.status()).toBe(200);
  expect((await login.json()).data.user.email).toBe("viewer01@streamsphere.test");
  expect(login.headers()["set-cookie"]).toMatch(/ss_refresh=.*HttpOnly/i);
  expect((await page.request.post("/api/v1/auth/refresh")).status()).toBe(200); // cookie sent back through the proxy
});
