// Derives the SQLite demo-mode schema from the single PostgreSQL schema (one source of truth).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const src = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
const out = src
  .replace('provider = "postgresql"', 'provider = "sqlite"')
  .replace('output       = "../src/generated/pg"', 'output       = "../../src/generated/sqlite"');
mkdirSync(new URL("../prisma/sqlite/", import.meta.url), { recursive: true });
writeFileSync(new URL("../prisma/sqlite/schema.prisma", import.meta.url), "// GENERATED from ../schema.prisma — do not edit\n" + out);
console.log("wrote prisma/sqlite/schema.prisma");
