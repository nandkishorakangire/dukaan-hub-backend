#!/usr/bin/env bash
set -euo pipefail

: "${PRIMARY_HOST:=postgres-primary}"
: "${PRIMARY_PORT:=5432}"
: "${REPLICATION_USER:=replicator}"
: "${REPLICATION_PASSWORD:=change-me-replication-password}"
: "${REPLICATION_SLOT:=replica_slot_1}"
: "${POSTGRES_USER:=postgres}"

export PGPASSWORD="$REPLICATION_PASSWORD"

if [ ! -s "/var/lib/postgresql/data/PG_VERSION" ]; then
  echo "Replica data dir empty. Bootstrapping from primary ${PRIMARY_HOST}:${PRIMARY_PORT}..."
  until pg_isready -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -U "$POSTGRES_USER" -d postgres; do
    echo "Waiting for primary..."
    sleep 2
  done

  rm -rf /var/lib/postgresql/data/*
  # -R writes standby.signal and primary_conninfo
  pg_basebackup \
    -h "$PRIMARY_HOST" \
    -p "$PRIMARY_PORT" \
    -D /var/lib/postgresql/data \
    -U "$REPLICATION_USER" \
    -Fp -Xs -P -R \
    -S "$REPLICATION_SLOT"

  # Ensure slot name is used for streaming replication.
  {
    echo ""
    echo "primary_slot_name = '${REPLICATION_SLOT}'"
    echo "hot_standby = on"
  } >> /var/lib/postgresql/data/postgresql.auto.conf

  chown -R postgres:postgres /var/lib/postgresql/data || true
  chmod 700 /var/lib/postgresql/data || true
  echo "Replica bootstrap complete."
else
  echo "Replica data dir exists; starting existing replica."
fi

# Start postgres as postgres user.
chown -R postgres:postgres /var/lib/postgresql/data || true
if command -v gosu >/dev/null 2>&1; then
  exec gosu postgres postgres -c hot_standby=on -c listen_addresses='*'
else
  exec runuser -u postgres -- postgres -c hot_standby=on -c listen_addresses='*'
fi
