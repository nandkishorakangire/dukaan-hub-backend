'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import MonitorNav from './components/MonitorNav';
import { Donut, formatClock, formatNumber, Icon, MiniBars, Panel, Sparkline, StatCard, type Tone } from './components/ui';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API = `${API_BASE}/api/v1`;
const REFRESH_INTERVAL_MS = 5000;

interface RecentRequest {
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  at: string;
}

interface Analytics {
  total: number;
  active: number;
  failures: number;
  uptime_seconds: number;
  average_latency_ms: number;
  by_status: Record<string, number>;
  by_method: Record<string, number>;
  recent: RecentRequest[];
}

interface SystemInfo {
  memory: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
  };
  nodeVersion: string;
  platform: string;
  arch: string;
  pid: number;
}

interface StatusResponse {
  status: 'ok' | 'degraded';
  database: 'up' | 'down';
  uptime: number;
  timestamp: string;
  version: string;
  system: SystemInfo;
  analytics: Analytics;
}

interface HealthResponse {
  status: string;
  database: string;
}

interface DbConnectionInfo {
  provider: string | null;
  host: string | null;
  port: number | null;
  database: string | null;
  schema: string | null;
  sslmode: string | null;
  user: string | null;
  pooled_hint: boolean;
}

interface DatabaseStatusResponse {
  status: 'up' | 'down';
  latency_ms: number | null;
  checked_at: string;
  connection: DbConnectionInfo | null;
  direct_connection: DbConnectionInfo | null;
  config: {
    runtime_url_configured: boolean;
    direct_url_configured: boolean;
    backup_url_configured: boolean;
    runtime_env: string | null;
    direct_env: string | null;
    backup_env: string | null;
    supported_providers: string[];
    orm: { name: string; version: string };
  };
  server: {
    version: string | null;
    database: string | null;
    schema: string | null;
    server_time: string | null;
    timezone: string | null;
    server_addr: string | null;
    server_port: number | null;
  } | null;
  size: { bytes: number | null; pretty: string | null } | null;
  migrations: { applied_count: number | null; last_applied_at: string | null; last_migration: string | null } | null;
  tables: Array<{ name: string; rows_estimate: number }> | null;
  replication_backup: { configured: boolean; env: string | null; note: string };
  error: string | null;
  took_ms: number;
}

/* ------------------------------- formatting ------------------------------ */

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** i;
  return `${scaled >= 100 || i === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[i]}`;
}

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/* -------------------------------- components ------------------------------ */

function Meter({
  label,
  value,
  max,
  display,
  color,
}: {
  label: string;
  value: number;
  max: number;
  display: string;
  color: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <strong>{display}</strong>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default function MonitorPage() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [db, setDb] = useState<DatabaseStatusResponse | null>(null);
  const [metrics, setMetrics] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [showMetrics, setShowMetrics] = useState(false);
  const [metricFilter, setMetricFilter] = useState('');

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [statusRes, healthRes, dbRes, metricsRes] = await Promise.all([
        fetch(`${API}/monitor/status`, { cache: 'no-store' }),
        fetch(`${API}/monitor/health`, { cache: 'no-store' }),
        fetch(`${API}/monitor/database`, { cache: 'no-store' }),
        fetch(`${API_BASE}/metrics`, { cache: 'no-store' }),
      ]);

      if (!statusRes.ok) throw new Error(`Status endpoint returned ${statusRes.status}`);

      setStatus((await statusRes.json()) as StatusResponse);
      if (healthRes.ok) setHealth((await healthRes.json()) as HealthResponse);
      if (dbRes.ok) setDb((await dbRes.json()) as DatabaseStatusResponse);
      if (metricsRes.ok) setMetrics(await metricsRes.text());
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the API');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const overallTone: Tone = !status
    ? 'neutral'
    : status.status === 'ok' && status.database === 'up'
      ? 'good'
      : 'bad';
  const analytics = status?.analytics;

  const heapPct =
    status && status.system.memory.heapTotal > 0
      ? Math.round((status.system.memory.heapUsed / status.system.memory.heapTotal) * 100)
      : 0;

  const statusBuckets = useMemo(() => {
    const source = analytics?.by_status ?? {};
    return [
      { key: '2xx', label: '2xx Success', count: source['2xx'] ?? 0, color: '#34d399' },
      { key: '3xx', label: '3xx Redirect', count: source['3xx'] ?? 0, color: '#38bdf8' },
      { key: '4xx', label: '4xx Client', count: source['4xx'] ?? 0, color: '#fbbf24' },
      { key: '5xx', label: '5xx Server', count: source['5xx'] ?? 0, color: '#fb7185' },
    ];
  }, [analytics?.by_status]);

  const methodEntries = useMemo(
    () => Object.entries(analytics?.by_method ?? {}).sort((a, b) => b[1] - a[1]),
    [analytics?.by_method],
  );

  const latencySeries = useMemo(() => {
    const recent = [...(analytics?.recent ?? [])].reverse();
    return recent.map((r) => r.duration_ms);
  }, [analytics?.recent]);

  const filteredMetrics = useMemo(() => {
    if (!metricFilter.trim()) return metrics;
    const needle = metricFilter.trim().toLowerCase();
    return metrics
      .split('\n')
      .filter((line) => line.toLowerCase().includes(needle))
      .join('\n');
  }, [metrics, metricFilter]);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="activity" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Monitor</span>
            </h1>
            <p>Server status, analytics &amp; infrastructure metrics</p>
          </div>
        </div>

        <div className="topbar-right">
          <span className={`live-pill tone-${overallTone}`}>
            <span className="live-dot" />
            {!status ? 'Connecting' : status.status === 'ok' ? 'All systems live' : 'Degraded'}
          </span>
          <div className="updated">
            <span>
              {lastUpdated
                ? `Updated ${formatClock(lastUpdated.toISOString())}`
                : 'Waiting for data…'}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              disabled={refreshing}
              className="refresh-btn"
              aria-label="Refresh now"
            >
              <Icon name="refresh" size={16} />
              <span>{refreshing ? 'Refreshing' : 'Refresh'}</span>
            </button>
          </div>
        </div>
      </header>

      <MonitorNav active="overview" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Connection issue:</strong> {error}. Retrying automatically every{' '}
            {REFRESH_INTERVAL_MS / 1000}s.
          </span>
        </div>
      ) : null}

      {status && status.status !== 'ok' ? (
        <div className="banner banner-warn">
          <Icon name="alert" size={18} />
          <span>
            Service is reporting a degraded state. Check the database and recent 5xx responses
            below.
          </span>
        </div>
      ) : null}

      {/* Headline metrics */}
      <section className="stat-grid" aria-label="Key metrics">
        <StatCard
          label="Server status"
          value={status ? (status.status === 'ok' ? 'Healthy' : 'Degraded') : '—'}
          sub={status ? `API v${status.version}` : 'Connecting…'}
          tone={overallTone}
          icon="activity"
        />
        <StatCard
          label="Database"
          value={status ? (status.database === 'up' ? 'Connected' : 'Offline') : '-'}
          sub={db ? `Latency ${db.latency_ms ?? '-'} ms · ${db.config.runtime_env ?? 'DATABASE_URL'}` : health ? `Health probe: ${health.status}` : 'Checking connection'}
          tone={status?.database === 'up' ? 'good' : status ? 'bad' : 'neutral'}
          icon="database"
        />
        <StatCard
          label="Process uptime"
          value={status ? formatUptime(status.uptime) : '—'}
          sub={status ? `Since ${formatClock(status.timestamp)}` : undefined}
          tone="info"
          icon="clock"
        />
        <StatCard
          label="Total requests"
          value={status ? formatNumber(analytics?.total ?? 0) : '—'}
          sub={analytics ? `${formatNumber(analytics.uptime_seconds)}s tracked` : undefined}
          tone="info"
          icon="requests"
        />
        <StatCard
          label="In flight now"
          value={analytics ? formatNumber(analytics.active) : '—'}
          sub="Active requests"
          tone="info"
          icon="pulse"
        />
        <StatCard
          label="System failures"
          value={analytics ? formatNumber(analytics.failures) : '—'}
          sub={analytics ? `Avg latency ${analytics.average_latency_ms} ms` : undefined}
          tone={analytics && analytics.failures > 0 ? 'bad' : 'good'}
          icon="alert"
        />
      </section>

      <div className="split">
        {/* Resource usage */}
        <Panel
          title="Resource usage"
          subtitle="Live Node.js process memory"
          action={
            <span className="chip">
              <Icon name="memory" size={14} /> {status?.system.nodeVersion ?? '—'}
            </span>
          }
        >
          {status ? (
            <div className="panel-body">
              <Meter
                label="Heap in use"
                value={status.system.memory.heapUsed}
                max={status.system.memory.heapTotal}
                display={`${formatBytes(status.system.memory.heapUsed)} / ${formatBytes(status.system.memory.heapTotal)} · ${heapPct}%`}
                color="linear-gradient(90deg, #22d3ee, #6366f1)"
              />
              <div className="kv-list">
                <div className="kv">
                  <span>Resident (RSS)</span>
                  <strong>{formatBytes(status.system.memory.rss)}</strong>
                </div>
                <div className="kv">
                  <span>External</span>
                  <strong>{formatBytes(status.system.memory.external)}</strong>
                </div>
                <div className="kv">
                  <span>Array buffers</span>
                  <strong>{formatBytes(status.system.memory.arrayBuffers)}</strong>
                </div>
                <div className="kv">
                  <span>Heap total</span>
                  <strong>{formatBytes(status.system.memory.heapTotal)}</strong>
                </div>
              </div>
            </div>
          ) : (
            <div className="skeleton" />
          )}
        </Panel>

        {/* System info */}
        <Panel
          title="Runtime"
          subtitle="Host and process details"
          action={
            <span className="chip">
              <Icon name="server" size={14} /> PID {status?.system.pid ?? '—'}
            </span>
          }
        >
          {status ? (
            <div className="panel-body kv-list">
              <div className="kv">
                <span>Node.js</span>
                <strong>{status.system.nodeVersion}</strong>
              </div>
              <div className="kv">
                <span>Platform</span>
                <strong>
                  {status.system.platform} · {status.system.arch}
                </strong>
              </div>
              <div className="kv">
                <span>Process ID</span>
                <strong>{status.system.pid}</strong>
              </div>
              <div className="kv">
                <span>API version</span>
                <strong>{status.version}</strong>
              </div>
              <div className="kv">
                <span>Last sampled</span>
                <strong>{formatClock(status.timestamp)}</strong>
              </div>
              <div className="kv">
                <span>Updated</span>
                <strong>{lastUpdated ? formatClock(lastUpdated.toISOString()) : '—'}</strong>
              </div>
            </div>
          ) : (
            <div className="skeleton" />
          )}
        </Panel>
      </div>

      <div className="split">
        {/* Traffic analytics */}
        <Panel
          title="Traffic analytics"
          subtitle={`${formatNumber(analytics?.total ?? 0)} requests recorded`}
        >
          <div className="panel-body">
            <div style={{ display: 'grid', gap: 18 }}>
              <div>
                <h3 className="sub-title">Response status distribution</h3>
                <Donut
                  segments={statusBuckets.map((b) => ({ label: b.label, value: b.count, color: b.color }))}
                  centerValue={formatNumber(analytics?.total ?? 0)}
                  centerLabel="requests"
                />
              </div>

              <div className="divider" style={{ margin: 0 }} />

              <div>
                <h3 className="sub-title">Recent latency (ms) - last {latencySeries.length || 0} requests</h3>
                {latencySeries.length ? (
                  <Sparkline values={latencySeries} color="#22d3ee" label="Request duration (ms), oldest → newest" />
                ) : (
                  <p className="empty">No request latency samples yet.</p>
                )}
              </div>

              <div className="divider" style={{ margin: 0 }} />

              <div>
                <h3 className="sub-title">By HTTP method</h3>
                {methodEntries.length ? (
                  <MiniBars
                    items={methodEntries.map(([method, count]) => ({
                      label: method,
                      value: count,
                      color:
                        method === 'GET' ? '#7dd3fc' :
                        method === 'POST' ? '#86efac' :
                        method === 'PUT' || method === 'PATCH' ? '#fcd34d' :
                        method === 'DELETE' ? '#fda4af' : '#a78bfa',
                    }))}
                  />
                ) : (
                  <p className="empty">No application traffic recorded yet.</p>
                )}
              </div>
            </div>
          </div>
        </Panel>

        {/* Recent failures / requests */}
        <Panel title="Recent requests" subtitle="Latest 20 application calls (monitoring excluded)">
          <div className="panel-body table-wrap">
            {analytics?.recent?.length ? (
              <table className="req-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Method</th>
                    <th>Path</th>
                    <th>Status</th>
                    <th>ms</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.recent.map((req, idx) => (
                    <tr key={`${req.at}-${idx}`}>
                      <td className="muted">{formatClock(req.at)}</td>
                      <td>
                        <span className={`method method-${req.method.toLowerCase()}`}>
                          {req.method}
                        </span>
                      </td>
                      <td className="path" title={req.path}>
                        {req.path}
                      </td>
                      <td>
                        <span className={`code code-${Math.floor(req.status / 100)}xx`}>
                          {req.status}
                        </span>
                      </td>
                      <td className="muted">{req.duration_ms}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="empty">
                No requests recorded yet. Make a call to any API route to see it here.
              </p>
            )}
          </div>
        </Panel>
      </div>

      {/* Prometheus metrics */}
      <Panel
        title="Prometheus metrics"
        subtitle="Raw /metrics output - scrape-ready for Grafana"
        action={
          <button type="button" className="ghost-btn" onClick={() => setShowMetrics((v) => !v)}>
            {showMetrics ? 'Hide' : 'Show'} metrics
          </button>
        }
      >
        {showMetrics ? (
          <div className="panel-body">
            <div className="metrics-toolbar">
              <input
                type="search"
                value={metricFilter}
                onChange={(event) => setMetricFilter(event.target.value)}
                placeholder="Filter metrics (e.g. http_requests, process_cpu)"
                aria-label="Filter metrics"
              />
              <span className="chip">
                <Icon name="external" size={14} /> /metrics
              </span>
            </div>
            <pre className="metrics-output">{filteredMetrics || 'No metrics available.'}</pre>
          </div>
        ) : null}
      </Panel>

      <Panel
        title="Hosted endpoints"
        subtitle="Key backend surfaces exposed by this server"
      >
        <div className="panel-body kv-list">
          {[
            { label: 'API docs', value: '/docs/api', href: '/docs/api' },
            { label: 'Webhook docs', value: '/docs/webhooks', href: '/docs/webhooks' },
            { label: 'Events docs', value: '/docs/events', href: '/docs/events' },
            { label: 'Docs index', value: '/docs', href: '/docs' },
            { label: 'OpenAPI JSON', value: '/docs/api-json', href: '/docs/api-json' },
            { label: 'API base', value: '/api/v1', href: '/api/v1' },
            { label: 'Server monitor', value: '/monitor/', href: '/monitor/' },
            { label: 'Socket.IO', value: '/realtime/v1/socket.io', href: '/realtime/v1/socket.io' },
            { label: 'Prometheus metrics', value: '/metrics', href: '/metrics' },
            { label: 'Health', value: '/health', href: '/health' },
            { label: 'Readiness', value: '/readyz', href: '/readyz' },
            { label: 'Liveness', value: '/livez', href: '/livez' },
            { label: 'Webhook events', value: '/realtime/v1/admin/webhook-events', href: '/realtime/v1/admin/webhook-events' },
            { label: 'Privacy policy', value: '/api/v1/public/legal/privacy-policy', href: '/api/v1/public/legal/privacy-policy' },
            { label: 'Terms', value: '/api/v1/public/legal/terms', href: '/api/v1/public/legal/terms' },
            { label: 'Monitor status', value: '/api/v1/monitor/status', href: '/api/v1/monitor/status' },
            { label: 'Monitor health', value: '/api/v1/monitor/health', href: '/api/v1/monitor/health' },
            { label: 'Monitor database', value: '/api/v1/monitor/database', href: '/api/v1/monitor/database' },
          ].map((item) => (
            <div className="kv" key={item.label}>
              <span>{item.label}</span>
              <strong>
                <a href={item.href} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)', textDecoration: 'none' }}>
                  {item.value}
                </a>
              </strong>
            </div>
          ))}
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub server monitor · auto-refresh every {REFRESH_INTERVAL_MS / 1000}s</span>
        <span>
          Endpoints: <code>/api/v1/monitor/status</code> · <code>/api/v1/monitor/health</code> ·{' '}
          <code>/api/v1/monitor/database</code> · <code>/metrics</code>
        </span>
      </footer>
    </main>
  );
}
