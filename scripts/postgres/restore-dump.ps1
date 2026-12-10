param(
  [Parameter(Mandatory = $true)][string]$DumpFile,
  [string]$Database = "dukaanhub",
  [string]$EnvFile = ".env.postgres.local",
  [string]$ComposeFile = "docker-compose.postgres.local-ha.yml"
)

$ErrorActionPreference = "Stop"
# Restores a custom-format pg_dump (.dump) into the target DB on primary.
# The dump file must be present inside the postgres-backup container volume (/backups/dumps/...)
# or copied there first.

Write-Host "Restoring $DumpFile into $Database on postgres-primary..."
docker compose -f $ComposeFile --env-file $EnvFile exec -T postgres-primary /bin/bash -lc "PGPASSWORD=\"\$POSTGRES_PASSWORD\" pg_restore -h localhost -p 5432 -U \"\$POSTGRES_USER\" -d \"$Database\" --clean --if-exists --no-owner --no-privileges \"$DumpFile\""
Write-Host "Restore complete."
