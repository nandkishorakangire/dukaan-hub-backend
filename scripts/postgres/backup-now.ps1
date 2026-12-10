param(
  [string]$EnvFile = ".env.postgres.local",
  [string]$ComposeFile = "docker-compose.postgres.local-ha.yml"
)

$ErrorActionPreference = "Stop"
Write-Host "Running on-demand logical dump + base backup..."
docker compose -f $ComposeFile --env-file $EnvFile exec -T postgres-backup /bin/bash -lc "/opt/backup/run-once.sh"
Write-Host "Done. Check ./backups volume (docker volume) or container logs."
