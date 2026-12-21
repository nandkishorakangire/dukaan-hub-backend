# Monitor Service Control (Ops)

## What exists
- Monitor UI: `/services` (register services, run status/start/stop/restart/kill/logs/ports/health, dry-run, dependency restart).
- Backend: audited monitor endpoints under `/v1/monitor/services/*`.
- Runtimes: `pm2`, `systemd`, `docker`, `windows-service`, `kubernetes` (kubectl), `remote-agent` (HTTP).
- Metrics: `GET /v1/monitor/services/metrics/host`, `POST /v1/monitor/services/:id/metrics`.
- Timeseries/approvals tables: `monitor_service_metric_snapshots`, `monitor_service_action_approvals` (foundation).

## Security controls
- System-admin only for actions.
- `MONITOR_SERVICE_CONTROL_ENABLED=true|false`
- `MONITOR_SERVICE_ALLOWED_RUNTIMES=pm2,systemd,docker,windows-service,kubernetes,remote-agent`
- Per-service `config_json.deniedActions` (e.g. `["kill"]`).
- Secret redaction in API output (token/secret/password/apiKey/bearer).
- Prefer registry + command overrides over raw shell.

## Remote agent deployment
Use `scripts/monitor-service-agent.mjs` on each VM/node.

### Env
- `MONITOR_AGENT_PORT=5055`
- `MONITOR_AGENT_TOKEN=<strong-random>`
- `MONITOR_AGENT_ALLOWED_ACTIONS=status,start,stop,restart,kill,logs,ports,health`

### Run (pm2)
```bash
pm2 start scripts/monitor-service-agent.mjs --name dukaanhub-monitor-agent --interpreter node
pm2 save
```

### systemd (example)
```ini
[Unit]
Description=DukaanHub Monitor Agent
After=network.target

[Service]
WorkingDirectory=/opt/dukaanhub-backend
ExecStart=/usr/bin/node scripts/monitor-service-agent.mjs
Environment=MONITOR_AGENT_PORT=5055
Environment=MONITOR_AGENT_TOKEN=change-me
Restart=always
User=dukaanhub

[Install]
WantedBy=multi-user.target
```

### Docker (example)
Run with a Dockerfile that copies `scripts/monitor-service-agent.mjs` and sets envs; expose port 5055 only on private network.

### mTLS / network allowlist
- Put agent behind nginx/caddy with mTLS or IP allowlist.
- Allow only monitor backend source IPs.
- Do not expose agent publicly.

## Kubernetes
Set service runtime=`kubernetes` and `config_json`:
```json
{"namespace":"prod","kind":"deployment","resource":"dukaanhub-api","context":"prod-cluster","selector":"app=dukaanhub-api","replicas":2}
```

## Production hardening checklist
- Per-node/service RBAC and approval workflow (approval table exists; wire UI/flow per org policy).
- Store agent tokens in secret manager/vault; rotate regularly.
- Add SSE/WebSocket log/metrics streaming and alerting workers.
- Add rollout watch (`kubectl rollout status`) and kube RBAC-limited service accounts.
- Add integration tests per runtime/agent in CI with mocked command runners.
