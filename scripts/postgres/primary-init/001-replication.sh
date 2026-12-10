#!/usr/bin/env bash
set -euo pipefail

# Runs only on first primary initialization (docker-entrypoint-initdb.d).
# Creates app DB/user, monitor DB, replication user, replication slot, and pg_hba rules.

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${REPLICATION_USER}') THEN
    EXECUTE format('CREATE ROLE %I WITH REPLICATION LOGIN PASSWORD %L', '${REPLICATION_USER}', '${REPLICATION_PASSWORD}');
  END IF;
END
\$\$;

DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${APP_USER}') THEN
    EXECUTE format('CREATE ROLE %I WITH LOGIN PASSWORD %L', '${APP_USER}', '${APP_PASSWORD}');
  END IF;
END
\$\$;
EOSQL

# Create app DB if missing
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
SELECT format('CREATE DATABASE %I OWNER %I', '${APP_DB}', '${APP_USER}')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${APP_DB}')\gexec

SELECT format('CREATE DATABASE %I OWNER %I', '${MONITOR_DB}', '${APP_USER}')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${MONITOR_DB}')\gexec
EOSQL

# Physical replication slot for replica (safe if already exists check)
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = 'replica_slot_1') THEN
    PERFORM pg_create_physical_replication_slot('replica_slot_1');
  END IF;
END
\$\$;
EOSQL

# Allow replication connections from docker network. Keep auth strict (md5/scram).
# This file is inside PGDATA; append once.
HBA="$PGDATA/pg_hba.conf"
if ! grep -q "host replication ${REPLICATION_USER} 0.0.0.0/0 scram-sha-256" "$HBA"; then
  {
    echo ""
    echo "# Added by DukaanHub local HA setup"
    echo "host replication ${REPLICATION_USER} 0.0.0.0/0 scram-sha-256"
    echo "host replication ${REPLICATION_USER} ::0/0 scram-sha-256"
    echo "host all all 0.0.0.0/0 scram-sha-256"
    echo "host all all ::0/0 scram-sha-256"
  } >> "$HBA"
fi

mkdir -p /var/lib/postgresql/wal-archive
chmod 700 /var/lib/postgresql/wal-archive || true

echo "Primary init complete: app DB=${APP_DB}, monitor DB=${MONITOR_DB}, replication user=${REPLICATION_USER}"
