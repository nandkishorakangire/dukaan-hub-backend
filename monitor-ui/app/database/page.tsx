'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { formatClock, formatNumber, Icon, MiniBars, Panel, StatCard, type Tone } from '../components/ui';

const REFRESH_INTERVAL_MS = 10000;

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
  admin_personal?: {
    primary: { provider: string; ok: boolean; error?: string };
    replica: { enabled: boolean; provider?: string | null; ok?: boolean; error?: string };
    strategy: string;
    sync?: {
      enabled: boolean;
      intervalMinutes: number;
      dailyEnabled?: boolean;
      dailyAt?: string;
      nextDailyRunAt?: string | null;
      watcherIntervalSeconds?: number;
      mode: string;
      lock?: string;
      manualRateLimitPerMinute?: number;
      inFlight?: boolean;
      lastResult: null | { at?: string; ok?: boolean; skipped?: boolean; error?: string; profilesToPrimary?: number; profilesToReplica?: number; notesToPrimary?: number; notesToReplica?: number; conflictsResolved?: number };
    };
  };
  error: string | null;
  took_ms: number;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** i;
  return `${scaled >= 100 || i === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[i]}`;
}

export default function DatabaseMonitorPage() {
  const [db, setDb] = useState<DatabaseStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monitorFetch(`/monitor/database`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Database endpoint returned ${res.status}`);
      setDb((await res.json()) as DatabaseStatusResponse);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load database status');
    } finally {
      setLoading(false);
    }
  }, []);

  const runSync = useCallback(async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await monitorFetch(`/monitor/personal/sync`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Sync failed (${res.status})`);
      setSyncMsg(`Sync OK: +${data?.profilesToPrimary ?? 0} profiles→primary, +${data?.profilesToReplica ?? 0} profiles→replica, +${data?.notesToPrimary ?? 0} notes→primary, +${data?.notesToReplica ?? 0} notes→replica, conflicts=${data?.conflictsResolved ?? 0}`);
      await load();
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }, [load]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const tone: Tone = !db ? 'neutral' : db.status === 'up' ? 'good' : 'bad';

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="database" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Database</span>
            </h1>
            <p>PostgreSQL connection, health, migrations and backup replication status</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${tone}`}>
            <span className="live-dot" />
            {!db ? 'Checking' : db.status === 'up' ? 'Database connected' : 'Database down'}
          </span>
          <div className="updated">
            <span>{lastUpdated ? `Updated ${formatClock(lastUpdated.toISOString())}` : 'Waiting for data.'}</span>
            <button type="button" onClick={() => void load()} disabled={loading} className="refresh-btn" aria-label="Refresh now">
              <Icon name="refresh" size={16} />
              <span>{loading ? 'Refreshing' : 'Refresh'}</span>
            </button>
          </div>
        </div>
      </header>

      <MonitorNav active="database" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span><strong>Connection issue:</strong> {error}</span>
        </div>
      ) : null}

      {db?.error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span><strong>Database error:</strong> {db.error}</span>
        </div>
      ) : null}

      <section className="stat-grid" aria-label="Database metrics">
        <StatCard label="Status" value={db ? (db.status === 'up' ? 'Connected' : 'Down') : '-'} sub={db ? `Checked ${formatClock(db.checked_at)}` : 'Checking'} tone={tone} icon="database" />
        <StatCard label="Latency" value={db?.latency_ms != null ? `${db.latency_ms} ms` : '-'} sub={db ? `Probe took ${db.took_ms} ms` : undefined} tone={db && db.latency_ms != null && db.latency_ms < 200 ? 'good' : db ? 'warn' : 'neutral'} icon="pulse" />
        <StatCard label="DB size (used)" value={db?.size?.pretty ?? '-'} sub={db?.size?.bytes != null ? formatBytes(db.size.bytes) : undefined} tone="info" icon="server" />
        <StatCard label="Migrations" value={db?.migrations?.applied_count != null ? formatNumber(db.migrations.applied_count) : '-'} sub={db?.migrations?.last_applied_at ? `Last ${formatClock(db.migrations.last_applied_at)}` : 'No migration info'} tone="info" icon="activity" />
        <StatCard label="Runtime env" value={db?.config.runtime_env ?? '-'} sub={db?.config.direct_env ? `Direct: ${db.config.direct_env}` : 'Direct env not set'} tone="info" icon="settings" />
        <StatCard label="Backup replication" value={db?.replication_backup.configured ? 'Configured' : 'Not configured'} sub={db?.replication_backup.env ?? 'SUPABASE_BACKUP_DATABASE_URL not set'} tone={db?.replication_backup.configured ? 'good' : 'warn'} icon="external" />
      </section>

      <div className="split">
        <Panel title="Connection & configuration" subtitle="Resolved DB provider/env (secrets redacted)">
          <div className="panel-body kv-list">
            {db ? (
              <>
                <div className="kv"><span>Status</span><strong style={{ color: db.status === 'up' ? 'var(--good, #34d399)' : 'var(--bad, #fb7185)' }}>{db.status}</strong></div>
                <div className="kv"><span>ORM</span><strong>{db.config.orm.name} {db.config.orm.version}</strong></div>
                <div className="kv"><span>Runtime env selected</span><strong>{db.config.runtime_env ?? '-'}</strong></div>
                <div className="kv"><span>Direct env selected</span><strong>{db.config.direct_env ?? '-'}</strong></div>
                <div className="kv"><span>Runtime URL configured</span><strong>{String(db.config.runtime_url_configured)}</strong></div>
                <div className="kv"><span>Direct URL configured</span><strong>{String(db.config.direct_url_configured)}</strong></div>
                <div className="kv"><span>Host / port</span><strong>{db.connection?.host ?? '-'} / {db.connection?.port ?? '-'}</strong></div>
                <div className="kv"><span>Database / schema</span><strong>{db.connection?.database ?? '-'} / {db.connection?.schema ?? '-'}</strong></div>
                <div className="kv"><span>SSL mode</span><strong>{db.connection?.sslmode ?? '-'}</strong></div>
                <div className="kv"><span>Pooled hint</span><strong>{db.connection?.pooled_hint ? 'yes' : 'no/unknown'}</strong></div>
                <div className="kv"><span>Supported providers</span><strong>{db.config.supported_providers.join(', ')}</strong></div>
              </>
            ) : <div className="skeleton" />}
          </div>
        </Panel>

        <Panel title="Server & migrations" subtitle="Live Postgres server details">
          <div className="panel-body kv-list">
            {db ? (
              <>
                <div className="kv"><span>Server version</span><strong title={db.server?.version ?? ''}>{db.server?.version ?? '-'}</strong></div>
                <div className="kv"><span>Current database</span><strong>{db.server?.database ?? '-'}</strong></div>
                <div className="kv"><span>Current schema</span><strong>{db.server?.schema ?? '-'}</strong></div>
                <div className="kv"><span>Server time</span><strong>{db.server?.server_time ? formatClock(db.server.server_time) : '-'}</strong></div>
                <div className="kv"><span>Timezone</span><strong>{db.server?.timezone ?? '-'}</strong></div>
                <div className="kv"><span>Server addr / port</span><strong>{db.server?.server_addr ?? '-'} / {db.server?.server_port ?? '-'}</strong></div>
                <div className="kv"><span>DB size (used)</span><strong>{db.size?.pretty ?? '-'}{db.size?.bytes != null ? ` (${formatBytes(db.size.bytes)})` : ''}</strong></div>
                <div className="kv"><span>Applied migrations</span><strong>{db.migrations?.applied_count ?? '-'}</strong></div>
                <div className="kv"><span>Last migration</span><strong title={db.migrations?.last_migration ?? ''}>{db.migrations?.last_migration ?? '-'}</strong></div>
                <div className="kv"><span>Last applied at</span><strong>{db.migrations?.last_applied_at ? formatClock(db.migrations.last_applied_at) : '-'}</strong></div>
              </>
            ) : <div className="skeleton" />}
          </div>
        </Panel>
      </div>

      <Panel title="Backup / replication (Vercel primary -> Supabase backup)" subtitle="Async logical replication configuration status">
        <div className="panel-body kv-list">
          {db ? (
            <>
              <div className="kv"><span>Backup DB env configured</span><strong style={{ color: db.replication_backup.configured ? 'var(--good, #34d399)' : 'var(--warn, #fbbf24)' }}>{db.replication_backup.configured ? `yes (${db.replication_backup.env})` : 'no'}</strong></div>
              <div className="kv"><span>Backup env name</span><strong>{db.replication_backup.env ?? '-'}</strong></div>
              <div className="kv"><span>Runbook</span><strong><a href="https://github.com/nandkishorakangire/dukaan-hub-backend/blob/develop/docs/DB_REPLICATION_BACKUP.md" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>docs/DB_REPLICATION_BACKUP.md</a></strong></div>
              <div className="kv"><span>Note</span><strong>{db.replication_backup.note}</strong></div>
            </>
          ) : <div className="skeleton" />}
        </div>
      </Panel>

      <Panel title="Admin personal DB (separate)" subtitle="Primary managed Postgres + optional local SQLite replica (monitor-admin personal data)">
        <div className="panel-body kv-list">
          {db?.admin_personal ? (
            <>
              <div className="kv"><span>Strategy</span><strong>{db.admin_personal.strategy}</strong></div>
              <div className="kv"><span>Primary provider</span><strong>{db.admin_personal.primary.provider}</strong></div>
              <div className="kv"><span>Primary status</span><strong style={{ color: db.admin_personal.primary.ok ? 'var(--good, #34d399)' : 'var(--bad, #fb7185)' }}>{db.admin_personal.primary.ok ? 'connected' : 'down'}</strong></div>
              {db.admin_personal.primary.error ? <div className="kv"><span>Primary error</span><strong>{db.admin_personal.primary.error}</strong></div> : null}
              <div className="kv"><span>Replica enabled</span><strong>{db.admin_personal.replica.enabled ? 'yes' : 'no'}</strong></div>
              {db.admin_personal.replica.enabled ? (
                <>
                  <div className="kv"><span>Replica provider</span><strong>{db.admin_personal.replica.provider ?? '-'}</strong></div>
                  <div className="kv"><span>Replica status</span><strong style={{ color: db.admin_personal.replica.ok ? 'var(--good, #34d399)' : 'var(--warn, #fbbf24)' }}>{db.admin_personal.replica.ok ? 'connected' : 'down'}</strong></div>
                  {db.admin_personal.replica.error ? <div className="kv"><span>Replica error</span><strong>{db.admin_personal.replica.error}</strong></div> : null}
                </>
              ) : null}
              <div className="kv"><span>Sync mode</span><strong>{db.admin_personal.sync?.mode ?? '-'}</strong></div>
              <div className="kv"><span>Daily schedule</span><strong>{db.admin_personal.sync?.dailyEnabled ? `enabled @ ${db.admin_personal.sync?.dailyAt ?? '00:00'} (server time)` : 'disabled'}</strong></div>
              <div className="kv"><span>Next daily run</span><strong>{db.admin_personal.sync?.nextDailyRunAt ? formatClock(db.admin_personal.sync.nextDailyRunAt) : '-'}</strong></div>
              <div className="kv"><span>Watcher / interval</span><strong>{db.admin_personal.sync?.watcherIntervalSeconds ? `${db.admin_personal.sync.watcherIntervalSeconds}s watcher` : `interval ${db.admin_personal.sync?.intervalMinutes ?? '-'} min`} (startup + scheduled + manual)</strong></div>
              <div className="kv"><span>Sync lock/rate limit</span><strong>{db.admin_personal.sync?.lock ?? '-'}; manual {db.admin_personal.sync?.manualRateLimitPerMinute ?? '-'} / min</strong></div>
              <div className="kv"><span>Last sync</span><strong>{db.admin_personal.sync?.lastResult?.at ? `${db.admin_personal.sync.lastResult.ok ? 'ok' : (db.admin_personal.sync.lastResult.skipped ? 'skipped' : 'failed')} @ ${formatClock(String(db.admin_personal.sync.lastResult.at))}` : 'not run yet'}</strong></div>
              {db.admin_personal.sync?.lastResult ? (
                <div className="kv"><span>Last sync detail</span><strong>{db.admin_personal.sync.lastResult.ok ? `→primary P:${db.admin_personal.sync.lastResult.profilesToPrimary ?? 0} N:${db.admin_personal.sync.lastResult.notesToPrimary ?? 0} | →replica P:${db.admin_personal.sync.lastResult.profilesToReplica ?? 0} N:${db.admin_personal.sync.lastResult.notesToReplica ?? 0} | conflicts:${db.admin_personal.sync.lastResult.conflictsResolved ?? 0}` : (db.admin_personal.sync.lastResult.error || 'failed')}</strong></div>
              ) : null}
              <div className="kv"><span>Manual sync</span>
                <strong>
                  <button type="button" className="refresh-btn" onClick={() => void runSync()} disabled={syncing || !db.admin_personal.replica.enabled} aria-label="Sync admin personal DBs">
                    <Icon name="refresh" size={14} />
                    <span>{syncing ? 'Syncing...' : 'Sync now'}</span>
                  </button>
                </strong>
              </div>
              {syncMsg ? <div className="kv"><span>Sync result</span><strong>{syncMsg}</strong></div> : null}
            </>
          ) : <div className="skeleton" />}
        </div>
      </Panel>

      <Panel title="Top tables (estimated rows)" subtitle="From pg_stat_user_tables (estimates, not exact counts)">
        <div className="panel-body">
          {db?.tables?.length ? (
            <div style={{ display: 'grid', gap: 18 }}>
              <MiniBars
                items={db.tables.map((t, i) => ({
                  label: t.name,
                  value: t.rows_estimate,
                  color: ['#22d3ee', '#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#fb7185', '#38bdf8', '#86efac', '#fda4af', '#c4b5fd', '#67e8f9', '#fcd34d'][i % 12],
                }))}
              />
              <div className="divider" style={{ margin: 0 }} />
              <div className="table-wrap" style={{ padding: 0 }}>
                <table className="req-table">
                  <thead><tr><th>Table</th><th>Rows (est.)</th></tr></thead>
                  <tbody>
                    {db.tables.map((t) => (
                      <tr key={t.name}>
                        <td className="path">{t.name}</td>
                        <td className="muted">{formatNumber(t.rows_estimate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="empty">{db ? 'No table stats available.' : 'Loading...'}</p>
          )}
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub database monitor · auto-refresh every {REFRESH_INTERVAL_MS / 1000}s</span>
        <span>Endpoint: <code>/api/v1/monitor/database</code></span>
      </footer>
    </main>
  );
}
