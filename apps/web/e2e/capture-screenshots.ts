/**
 * Captures documentation screenshots from the running application (not a test).
 * Run: CHROME_PATH=... npx tsx e2e/capture-screenshots.ts
 */
import { chromium, type Page } from "@playwright/test";
import path from "node:path";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");

async function signIn(page: Page, email: string) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Demo@12345");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForLoadState("networkidle");
}
async function shot(page: Page, name: string, url?: string, full = false) {
  if (url) await page.goto(`${BASE}${url}`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });
  console.log("captured", name);
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await shot(page, "01-landing", "/");
  await shot(page, "02-login", "/login");
  await signIn(page, "viewer01@streamsphere.test");
  await shot(page, "03-home", "/browse");
  await page.mouse.wheel(0, 700);
  await shot(page, "04-home-rows");
  await shot(page, "05-movies", "/movies");
  await shot(page, "06-genres", "/genres");
  await page.goto(`${BASE}/search`);
  await page.getByLabel("Search titles").fill("the");
  await page.getByRole("button", { name: "Search" }).click();
  await shot(page, "07-search");
  await shot(page, "08-title-details", "/title/neon-horizon");
  await page.goto(`${BASE}/watch/the-quiet-harbor`);
  await page.waitForTimeout(2500);
  await page.locator("video").evaluate((v: HTMLVideoElement) => { v.muted = true; v.currentTime = 6; v.pause(); }).catch(() => undefined);
  await shot(page, "09-player");
  await shot(page, "10-my-list", "/my-list");
  await shot(page, "11-playlists", "/playlists");
  await shot(page, "12-history", "/history");
  await shot(page, "13-plans", "/plans");
  await shot(page, "14-account-devices", "/account", true);
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  await signIn(p2, "viewer09@streamsphere.test");
  await shot(p2, "15-expired-subscription-blocked", "/watch/neon-horizon");
  for (const [email, pages] of [
    ["editor@streamsphere.test", [["16-studio", "/studio"], ["17-studio-editor", "/studio/__first__"]]],
    ["mediaops@streamsphere.test", [["18-media-ops-jobs", "/media-ops"]]],
    ["support@streamsphere.test", [["20-support", "/support"]]],
    ["admin@streamsphere.test", [["21-admin-dashboard", "/admin"], ["23-incidents", "/admin/incidents"]]],
  ] as const) {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await c.newPage();
    await signIn(p, email);
    for (const [name, url] of pages) {
      if (url === "/studio/__first__") {
        await p.goto(`${BASE}/studio`);
        await p.getByRole("link", { name: "Edit" }).first().click();
        await shot(p, name, undefined, true);
        continue;
      }
      await shot(p, name, url);
      if (name === "18-media-ops-jobs") { await p.getByRole("tab", { name: "Media assets" }).click(); await shot(p, "19-media-ops-assets"); }
      if (name === "20-support") { await p.getByRole("button", { name: /Kofi Viewer/ }).click().catch(async () => p.locator("aside li button").nth(2).click()); await shot(p, "20-support-lookup", undefined, true); }
      if (name === "21-admin-dashboard") { await p.getByRole("tab", { name: "Users & roles" }).click(); await shot(p, "22-admin-users"); await p.getByRole("tab", { name: "System health" }).click(); await shot(p, "22b-admin-health"); await p.getByRole("tab", { name: "Audit log" }).click(); await shot(p, "22c-admin-audit"); }
      if (name === "23-incidents") {
        await p.getByRole("button", { name: /High CDN/ }).click();
        await p.waitForTimeout(4000);
        await p.getByRole("button", { name: "1 · Investigate" }).click();
        await p.waitForTimeout(3500);
        await shot(p, "24-incident-investigation", undefined, true);
        await p.getByRole("button", { name: "2 · Run recovery" }).click();
        await p.waitForTimeout(800);
        await p.getByLabel(/Resolution notes/).fill("Latency fault cleared; synthetic probe p95 back under 500 ms.");
        await p.getByRole("button", { name: "Verify & resolve" }).click();
        await p.waitForTimeout(2500);
        await shot(p, "25-incident-resolved", undefined, true);
      }
    }
  }
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  const mp = await m.newPage();
  await signIn(mp, "viewer01@streamsphere.test");
  await shot(mp, "26-mobile-home", "/browse");
  await browser.close();
})();
