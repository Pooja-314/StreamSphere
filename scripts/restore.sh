#!/usr/bin/env bash
# Restores a backup produced by backup.sh. Destructive: replaces the target database contents.
# Usage: DATABASE_URL=... [STORAGE_DIR=...] scripts/restore.sh backups/db-<stamp>.dump|.db [backups/media-<stamp>.tar.gz]
set -euo pipefail
DB_FILE="${1:?backup file required}"
MEDIA_FILE="${2:-}"
: "${DATABASE_URL:?DATABASE_URL is required}"
CHECKS="$(dirname "$DB_FILE")/checksums-$(basename "$DB_FILE" | sed -E 's/^db-([^.]+)\..*/\1/').sha256"
if [ -f "$CHECKS" ]; then (cd "$(dirname "$DB_FILE")" && sha256sum --check --ignore-missing "$(basename "$CHECKS")"); fi
if [ "${CONFIRM:-}" != "yes" ]; then
  read -r -p "This replaces all data in the target database. Type 'yes' to continue: " ans
  [ "$ans" = "yes" ] || { echo "aborted"; exit 1; }
fi
case "$DATABASE_URL" in
  postgres*) pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DATABASE_URL" "$DB_FILE" ;;
  file:*) cp "$DB_FILE" "${DATABASE_URL#file:}" ;;
esac
echo "Database restored from $DB_FILE"
if [ -n "$MEDIA_FILE" ]; then
  : "${STORAGE_DIR:?STORAGE_DIR required to restore media}"
  mkdir -p "$STORAGE_DIR" && tar -xzf "$MEDIA_FILE" -C "$STORAGE_DIR"
  echo "Media restored into $STORAGE_DIR"
fi
