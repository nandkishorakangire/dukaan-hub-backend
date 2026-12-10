#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_HOST:=postgres-primary}"
: "${POSTGRES_PORT:=5432}"
: "${POSTGRES_USER:=postgres}"
: "${POSTGRES_PASSWORD:=change-me-superuser-password}"
: "${POSTGRES_DB:=dukaanhub}"
: "${POSTGRES_MONITOR_DB:=dukaanhub_monitor}"
: "${DUMP_INTERVAL_SECONDS:=86400}"         # fallback if cron not used
: "${BASEBACKUP_INTERVAL_SECONDS:=86400}"   # fallback if cron not used
: "${BACKUP_RETENTION_DAYS:=14}"
: "${DUMP_RETENTION_DAYS:=14}"

export PGPASSWORD="$POSTGRES_PASSWORD"
mkdir -p /backups/dumps /backups/base /backups/logs

log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" | tee -a /backups/logs/backup.log; }

run_dump() {
  local ts db file
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  for db in "$POSTGRES_DB" "$POSTGRES_MONITOR_DB"; do
    file="/backups/dumps/${db}_${ts}.dump"
    log "Starting pg_dump for ${db} -> ${file}"
    pg_dump -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -Fc -Z 9 -d "$db" -f "$file"
    log "Completed pg_dump for ${db}"
  done

  # Full cluster logical backup (roles/tablespaces/globals)
  local globals="/backups/dumps/globals_${ts}.sql"
  log "Starting pg_dumpall --globals-only -> ${globals}"
  pg_dumpall -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" --globals-only > "$globals"
  log "Completed globals dump"
}

run_basebackup() {
  local ts dir
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  dir="/backups/base/basebackup_${ts}"
  mkdir -p "$dir"
  log "Starting pg_basebackup -> ${dir}"
  # Physical base backup (plain format). No -R so backup is not auto-configured as standby.
  # (-R is used only for replica bootstrap in scripts/postgres/replica/entrypoint.sh)
  pg_basebackup -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -D "$dir" -Fp -Xs -P
  tar -C /backups/base -czf "${dir}.tar.gz" "basebackup_${ts}"
  rm -rf "$dir"
  log "Completed pg_basebackup ${dir}.tar.gz"
}

prune_old() {
  log "Pruning dumps older than ${DUMP_RETENTION_DAYS} days and base backups older than ${BACKUP_RETENTION_DAYS} days"
  find /backups/dumps -type f -mtime "+${DUMP_RETENTION_DAYS}" -delete || true
  find /backups/base -type f -mtime "+${BACKUP_RETENTION_DAYS}" -delete || true
}

# Simple scheduler loop. Runs once on startup, then every interval.
# (DUMP_CRON/BASEBACKUP_CRON envs are documented; this loop keeps image dependency-free.)
log "Backup service started. host=${POSTGRES_HOST} db=${POSTGRES_DB} monitor_db=${POSTGRES_MONITOR_DB}"

last_dump=0
last_base=0

while true; do
  now=$(date +%s)

  if [ $((now - last_dump)) -ge "$DUMP_INTERVAL_SECONDS" ]; then
    if run_dump; then last_dump=$now; else log "ERROR: dump failed"; fi
    prune_old
  fi

  if [ $((now - last_base)) -ge "$BASEBACKUP_INTERVAL_SECONDS" ]; then
    if run_basebackup; then last_base=$now; else log "ERROR: base backup failed"; fi
    prune_old
  fi

  sleep 60
done
