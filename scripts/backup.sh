#!/usr/bin/env bash
# Backs up the database (PostgreSQL or SQLite demo mode) and local media storage.
# Usage: DATABASE_URL=... STORAGE_DIR=apps/api/storage scripts/backup.sh [backup-dir]
set -euo pipefail
OUT="${1:-backups}"
KEEP="${BACKUP_KEEP:-7}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT"
: "${DATABASE_URL:?DATABASE_URL is required}"
case "$DATABASE_URL" in
  postgres*)
    pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$OUT/db-$STAMP.dump"
    echo "PostgreSQL dump: $OUT/db-$STAMP.dump" ;;
  file:*)
    DB="${DATABASE_URL#file:}"
    sqlite3 "$DB" ".backup '$OUT/db-$STAMP.db'"   # online, consistent copy
    echo "SQLite backup: $OUT/db-$STAMP.db" ;;
  *) echo "Unsupported DATABASE_URL" >&2; exit 1 ;;
esac
if [ -d "${STORAGE_DIR:-}" ]; then
  tar -czf "$OUT/media-$STAMP.tar.gz" -C "$STORAGE_DIR" .
  echo "Media archive: $OUT/media-$STAMP.tar.gz"
fi
sha256sum "$OUT"/*-"$STAMP".* > "$OUT/checksums-$STAMP.sha256"
# retention: keep the newest $KEEP backups of each kind
for kind in db media checksums; do
  ls -1t "$OUT"/$kind-* 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm --
done
