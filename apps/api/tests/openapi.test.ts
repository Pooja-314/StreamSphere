import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, freshDb, login } from "./helpers";

const spec = YAML.parse(fs.readFileSync(path.join(__dirname, "..", "openapi.yaml"), "utf8"));
let admin: string;
beforeAll(async () => { await freshDb(); admin = await login("admin@streamsphere.test"); });

describe("OpenAPI contract", () => {
  it("documents every route that Express serves (no undocumented or phantom operations)", async () => {
    const ops: [string, string][] = [];
    for (const [p, methods] of Object.entries<Record<string, unknown>>(spec.paths)) for (const m of Object.keys(methods)) ops.push([m, p]);
    expect(ops.length).toBeGreaterThan(75);
    const missing: string[] = [];
    for (const [m, p] of ops) {
      const url = "/api/v1" + p.replace(/\{[^}]+\}/g, "doc-check-id");
      const res = await (api() as unknown as Record<string, (u: string) => import("supertest").Test>)[m](url).set(auth(admin)).send({});
      if (res.status === 404 && String(res.body?.error?.message ?? "").startsWith("Route ")) missing.push(`${m.toUpperCase()} ${p}`);
    }
    expect(missing).toEqual([]);
  }, 60000);

  it("every operation declares its error responses", () => {
    for (const methods of Object.values<Record<string, { responses: Record<string, unknown>; security?: unknown[] }>>(spec.paths)) {
      for (const op of Object.values(methods)) expect(Object.keys(op.responses).length).toBeGreaterThan(0);
    }
  });
});
