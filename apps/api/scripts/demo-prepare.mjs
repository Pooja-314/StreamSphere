// SQLite demo mode only: creates the schema on first boot or after an ephemeral-disk reset.
// Seeding then happens in the API process (SEED_ON_START=true) via ensureSeeded().
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const url = process.env.DATABASE_URL ?? "";
if (!url.startsWith("file:")) { console.error("demo-prepare: refusing to run without a file: DATABASE_URL"); process.exit(1); }
const file = path.resolve(url.slice(5));
fs.mkdirSync(path.dirname(file), { recursive: true });
const Database = require("better-sqlite3");
const db = new Database(file);
const has = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='User'").get().n;
if (!has) {
  db.exec(fs.readFileSync(new URL("../prisma/sqlite/init.sql", import.meta.url), "utf8"));
  console.log(`demo-prepare: created schema at ${file}`);
} else console.log(`demo-prepare: schema present at ${file}`);
db.pragma("journal_mode = WAL");
db.close();
