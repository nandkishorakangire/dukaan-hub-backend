#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_HOST:=postgres-primary}"
: "${POSTGRES_PORT:=5432}"
: "${POSTGRES_USER:=postgres}"
: "${POSTGRES_PASSWORD:=change-me-superuser-password}"
: "${POSTGRES_DB:=dukaanhub}"
: "${POSTGRES_MONITOR_DB:=dukaanhub_monitor}"

export PGPASSWORD="$POSTGRES_PASSWORD"
mkdir -p /backups/dumps /backups/base /backups/logs
ts="$(date -u +%Y%m%dT%H%M%SZ)"

for db in "$POSTGRES_DB" "$POSTGRES_MONITOR_DB"; do
  file="/backups/dumps/${db}_${ts}.dump"
  echo "pg_dump $db -> $file"
  pg_dump -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -Fc -Z 9 -d "$db" -f "$file"
done

echo "globals -> /backups/dumps/globals_${ts}.sql"
pg_dumpall -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" --globals-only > "/backups/dumps/globals_${ts}.sql"

dir="/backups/base/basebackup_${ts}"
mkdir -p "$dir"
echo "pg_basebackup -> $dir"
# NOTE: -R is intentionally NOT used for backup archives.
# -R writes standby.signal/primary_conninfo (correct for replica bootstrap, see scripts/postgres/replica/entrypoint.sh).
pg_basebackup -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -D "$dir" -Fp -Xs -P
tar -C /backups/base -czf "${dir}.tar.gz" "basebackup_${ts}"
rm -rf "$dir"
echo "Backup complete."
