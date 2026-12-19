#!/bin/sh
# Prepares the database for the selected mode, then execs the given command (API or worker).
set -e
case "$DATABASE_URL" in
  file:*)
    echo "[entrypoint] SQLite DEMO MODE (ephemeral) — preparing schema"
    node scripts/demo-prepare.mjs
    ;;
  postgres*)
    if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
      echo "[entrypoint] PostgreSQL — applying migrations"
      npx prisma migrate deploy
    fi
    ;;
  *) echo "[entrypoint] DATABASE_URL must be postgresql://... or file:..." >&2; exit 1 ;;
esac
exec "$@"
