import fs from "node:fs";
import path from "node:path";

/** Creates a fresh schema for the test run: SQLite file (default) or PostgreSQL (TEST_DATABASE_URL). */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "file:./data/test.db";
  const root = path.join(__dirname, "..");
  if (url.startsWith("file:")) {
    const file = path.resolve(root, url.slice(5));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(file, { force: true });
    const Database = require("better-sqlite3");
    const db = new Database(file);
    db.exec(fs.readFileSync(path.join(root, "prisma/sqlite/init.sql"), "utf8"));
    db.close();
    return;
  }
  const { Client } = require("pg");
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await c.query(fs.readFileSync(path.join(root, "prisma/migrations/20261220000000_init/migration.sql"), "utf8"));
  await c.end();
}
