param(
  [string]$EnvFile = ".env.postgres.local",
  [string]$ComposeFile = "docker-compose.postgres.local-ha.yml"
)

$ErrorActionPreference = "Stop"
Write-Host "Promoting replica to primary (manual failover)..."
docker compose -f $ComposeFile --env-file $EnvFile exec -T postgres-replica /bin/bash -lc "pg_ctl promote -D /var/lib/postgresql/data || psql -U \"$env:POSTGRES_USER\" -d postgres -c 'SELECT pg_promote();'"
Write-Host "Promotion command issued."
Write-Host "Next steps:"
Write-Host "1. Point DATABASE_URL to replica host/port (localhost:5433 by default)."
Write-Host "2. Rebuild/recreate old primary as a new replica before re-enabling it."
Write-Host "3. Verify writes: docker compose -f $ComposeFile --env-file $EnvFile exec -T postgres-replica psql -U postgres -d postgres -c 'SELECT pg_is_in_recovery();'"
