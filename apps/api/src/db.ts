import { PrismaClient as PgClient } from "./generated/pg/client";
import { config, isSqlite } from "./config";
export const isSqliteMode = isSqlite;

// Database-specific code lives only in this file. PostgreSQL is the system of record;
// SQLite is an explicit, opt-in demo mode selected solely by a file: DATABASE_URL.
function create(): PgClient {
  if (isSqlite) {
    const { PrismaClient } = require("./generated/sqlite/client");
    const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
    return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: config.DATABASE_URL }) }) as PgClient;
  }
  const { PrismaPg } = require("@prisma/adapter-pg");
  return new PgClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) });
}

export const prisma = create();
export type Tx = Parameters<Parameters<PgClient["$transaction"]>[0]>[0];
export type Db = PgClient | Tx;

/** Serialises concurrent per-user critical sections (device limits, checkout). SQLite already serialises writers. */
export async function lockUser(tx: Tx, userId: string) {
  if (isSqlite) {
    await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } }); // takes the write lock
    return;
  }
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

export const json = {
  parse: <T = Record<string, unknown>>(s: string | null | undefined, fallback = {} as T): T => {
    try { return s ? (JSON.parse(s) as T) : fallback; } catch { return fallback; }
  },
  str: (v: unknown) => JSON.stringify(v ?? {}),
};

/** Case-insensitive `contains`: PostgreSQL needs mode=insensitive; SQLite LIKE is already case-insensitive (ASCII). */
export const ci = (q: string) => (isSqlite ? { contains: q } : { contains: q, mode: "insensitive" as const });
