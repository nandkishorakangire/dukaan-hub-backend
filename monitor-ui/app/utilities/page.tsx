'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { formatBytes, formatClock, Icon, Panel } from '../components/ui';


interface HealthCheck {
  name: string;
  state: 'ok' | 'degraded' | 'unavailable';
  detail: string;
}

interface DiskInfo {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

interface FileEntry {
  name: string;
  path: string;
  type: 'directory' | 'file' | 'other';
  size: number;
  modifiedAt: string;
}

interface FileListResponse {
  path: string;
  parent: string;
  entries: FileEntry[];
  truncated: boolean;
}

interface FileContentResponse {
  path: string;
  size: number;
  content: string;
}

interface StorageProviderStatus {
  driver: string;
  configured: boolean;
  available: boolean;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
  failures: number;
  successes: number;
  limits?: { rps: number; concurrency: number; maxRetries: number; baseBackoffMs: number };
}

interface UtilityHealthResponse {
  generatedAt: string;
  checks: HealthCheck[];
  disk: DiskInfo[];
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    pid: number;
    uptimeSeconds: number;
    memory: {
      rss: number;
      heapTotal: number;
      heapUsed: number;
      external: number;
      arrayBuffers: number;
    };
    host?: {
      totalMemBytes: number;
      freeMemBytes: number;
      loadAverage: number[];
      cpuCount: number;
      cpuModel: string;
      osUptimeSeconds: number;
    };
  };
  dependencies: Record<string, string>;
  storage?: {
    preferredDriver: string;
    localRoot: string;
    configuredProviders: string[];
    providers: StorageProviderStatus[];
    recentFailures: Array<{ at: string; driver: string; operation: string; message: string; code?: string }>;
  };
}

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export default function ServerUtilitiesPage() {
  const [data, setData] = useState<UtilityHealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [files, setFiles] = useState<FileListResponse | null>(null);
  const [fileContent, setFileContent] = useState<FileContentResponse | null>(null);
  const [cleanupResult, setCleanupResult] = useState('');
  const [cleanupLimit, setCleanupLimit] = useState('200');
  const [quarantineMissing, setQuarantineMissing] = useState(false);
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await monitorFetch(`/monitor/utilities/health`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Health endpoint returned ${response.status}`);
      setData((await response.json()) as UtilityHealthResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load utilities');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const loadFiles = useCallback(async (path: string) => {
    try {
      const res = await monitorFetch(`/monitor/utilities/files?path=${encodeURIComponent(path)}`);
      if (!res.ok) throw new Error(`Files endpoint returned ${res.status}`);
      setFiles((await res.json()) as FileListResponse);
      setFileContent(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to list files');
    }
  }, []);

  useEffect(() => {
    void loadFiles('');
  }, [loadFiles]);

  const viewFile = async (path: string) => {
    try {
      const res = await monitorFetch(`/monitor/utilities/files/content?path=${encodeURIComponent(path)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Could not view file (status ${res.status}). Viewing requires system_admin.`);
      setFileContent(body as FileContentResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to view file');
    }
  };

  const runCleanup = async (dryRun: boolean) => {
    if (!dryRun && !window.confirm('Run media orphan cleanup now? This deletes storage objects for already-deleted media assets. Use Dry run first if unsure.')) return;
    setMaintenanceBusy(true);
    try {
      const res = await monitorFetch('/monitor/utilities/maintenance/media-cleanup', {
        method: 'POST',
        body: JSON.stringify({ dryRun, limit: Number(cleanupLimit) || 200, quarantineMissing }),
      });
      const body = await res.json().catch(() => ({}));
      setCleanupResult(JSON.stringify(body, null, 2));
      if (!res.ok) setError(`Media cleanup failed (status ${res.status}): ${body?.message || 'system_admin required'}`);
      else setError(null);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Media cleanup failed');
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const checksOk = data?.checks.filter((check) => check.state === 'ok').length ?? 0;
  const checkCount = data?.checks.length ?? 0;
  const appDisk = data?.disk[0];
  const entries = Object.entries(data?.dependencies ?? {});

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="pulse" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Utilities</span>
            </h1>
            <p>Deep health probes, disk space and installed dependencies</p>
          </div>
        </div>
        <div className="topbar-right">
          <span
            className={`live-pill tone-${checksOk === checkCount && checkCount > 0 ? 'good' : 'warn'}`}
          >
            <span className="live-dot" />
            {data ? `${checksOk}/${checkCount} checks healthy` : 'Connecting'}
          </span>
          <div className="updated">
            <span>{data ? `Updated ${formatClock(data.generatedAt)}` : 'Waiting for data…'}</span>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void load()}
              disabled={loading}
            >
              <Icon name="refresh" size={16} />
              <span>{loading ? 'Loading' : 'Refresh'}</span>
            </button>
          </div>
        </div>
      </header>

      <MonitorNav active="utilities" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Request issue:</strong> {error}. Retrying automatically every 30s.
          </span>
        </div>
      ) : null}

      <section className="stat-grid" aria-label="Utility summary">
        <article className="card stat-card tone-good">
          <div className="stat-top">
            <span className="stat-label">Healthy checks</span>
            <span className="stat-icon">
              <Icon name="check" />
            </span>
          </div>
          <div className="stat-value">{data ? `${checksOk}/${checkCount}` : '—'}</div>
          <div className="stat-sub">Probes passing</div>
        </article>
        <article className="card stat-card tone-info">
          <div className="stat-top">
            <span className="stat-label">App disk used</span>
            <span className="stat-icon">
              <Icon name="server" />
            </span>
          </div>
          <div className="stat-value">{appDisk ? `${appDisk.usedPercent}%` : '—'}</div>
          <div className="stat-sub">
            {appDisk ? `${formatBytes(appDisk.freeBytes)} free` : 'Checking disk'}
          </div>
        </article>
        <article className="card stat-card tone-info">
          <div className="stat-top">
            <span className="stat-label">Runtime</span>
            <span className="stat-icon">
              <Icon name="node" />
            </span>
          </div>
          <div className="stat-value">{data?.runtime.nodeVersion ?? '—'}</div>
          <div className="stat-sub">
            {data ? `${data.runtime.platform} · ${data.runtime.arch}` : 'Checking runtime'}
          </div>
        </article>
        <article className="card stat-card tone-info">
          <div className="stat-top">
            <span className="stat-label">Process uptime</span>
            <span className="stat-icon">
              <Icon name="clock" />
            </span>
          </div>
          <div className="stat-value">{data ? formatUptime(data.runtime.uptimeSeconds) : '—'}</div>
          <div className="stat-sub">{data ? `PID ${data.runtime.pid}` : 'Checking process'}</div>
        </article>
      </section>

      <Panel
        title="Health checks"
        subtitle="Database, environment and local paths"
        action={
          <span className="chip">
            <Icon name="pulse" size={14} /> Auto-refresh 30s
          </span>
        }
      >
        <div className="panel-body">
          {data ? (
            <div className="check-list">
              {data.checks.map((check) => (
                <div className="check-row" key={check.name}>
                  <span className={`status-badge ${check.state === 'ok' ? 'passed' : 'failed'}`}>
                    {check.state}
                  </span>
                  <strong>{check.name}</strong>
                  <span className="check-detail" title={check.detail}>
                    {check.detail}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="skeleton" />
          )}
        </div>
      </Panel>

      <div className="split">
        <Panel title="Disk space" subtitle="Application host filesystem (app directory, uploads, temp) — not the managed DB VM">
          <div className="panel-body">
            {data ? (
              data.disk.map((disk) => (
                <div className="meter" key={disk.path}>
                  <div className="meter-head">
                    <span title={disk.path}>{disk.path}</span>
                    <strong>
                      {disk.usedPercent}% · {formatBytes(disk.freeBytes)} free
                    </strong>
                  </div>
                  <div className="meter-track">
                    <div
                      className="meter-fill"
                      style={{
                        width: `${disk.usedPercent}%`,
                        background:
                          disk.usedPercent > 85
                            ? '#fb7185'
                            : 'linear-gradient(90deg, #22d3ee, #6366f1)',
                      }}
                    />
                  </div>
                </div>
              ))
            ) : (
              <div className="skeleton" />
            )}
          </div>
        </Panel>

        <Panel title="Process & memory" subtitle="Node.js runtime snapshot">
          <div className="panel-body kv-list">
            {data ? (
              <>
                <div className="kv">
                  <span>Node.js</span>
                  <strong>{data.runtime.nodeVersion}</strong>
                </div>
                <div className="kv">
                  <span>Platform</span>
                  <strong>
                    {data.runtime.platform} · {data.runtime.arch}
                  </strong>
                </div>
                <div className="kv">
                  <span>Process ID</span>
                  <strong>{data.runtime.pid}</strong>
                </div>
                <div className="kv">
                  <span>Resident (RSS)</span>
                  <strong>{formatBytes(data.runtime.memory.rss)}</strong>
                </div>
                <div className="kv">
                  <span>Heap used / total</span>
                  <strong>
                    {formatBytes(data.runtime.memory.heapUsed)} /{' '}
                    {formatBytes(data.runtime.memory.heapTotal)}
                  </strong>
                </div>
                <div className="kv">
                  <span>External</span>
                  <strong>{formatBytes(data.runtime.memory.external)}</strong>
                </div>
                <div className="kv">
                  <span>Array buffers</span>
                  <strong>{formatBytes(data.runtime.memory.arrayBuffers)}</strong>
                </div>
                {data.runtime.host ? (
                  <>
                    <div className="kv">
                      <span>Host CPUs</span>
                      <strong>{data.runtime.host.cpuCount} · {data.runtime.host.cpuModel}</strong>
                    </div>
                    <div className="kv">
                      <span>Host memory free</span>
                      <strong>{formatBytes(data.runtime.host.freeMemBytes)} / {formatBytes(data.runtime.host.totalMemBytes)}</strong>
                    </div>
                    <div className="kv">
                      <span>Load average (1/5/15m)</span>
                      <strong>{data.runtime.host.loadAverage.map((v) => v.toFixed(2)).join(' · ')}</strong>
                    </div>
                    <div className="kv">
                      <span>Host uptime</span>
                      <strong>{formatUptime(data.runtime.host.osUptimeSeconds)}</strong>
                    </div>
                  </>
                ) : null}
              </>
            ) : (
              <div className="skeleton" />
            )}
          </div>
        </Panel>
      </div>

      <Panel title="Server files" subtitle="Read-only browser inside the application directory (`.git`/`node_modules` hidden; viewing text files requires system_admin)">
        <div className="panel-body">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <span className="chip"><Icon name="server" size={14} /> {files ? (files.path || '.') : '…'}</span>
            {files && files.path ? (
              <button type="button" className="ghost-btn" onClick={() => void loadFiles(files.parent)}>Up one level</button>
            ) : null}
            <button type="button" className="ghost-btn" onClick={() => void loadFiles(files?.path ?? '')}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
            {files?.truncated ? <span className="muted">Showing first 500 entries</span> : null}
          </div>
          {files ? (
            <div className="table-wrap">
              <table className="req-table">
                <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Modified</th></tr></thead>
                <tbody>
                  {files.entries.map((entry) => (
                    <tr key={entry.path}>
                      <td>
                        {entry.type === 'directory' ? (
                          <button type="button" className="ghost-btn" style={{ padding: '4px 10px' }} onClick={() => void loadFiles(entry.path)}>
                            <Icon name="server" size={13} /> {entry.name}
                          </button>
                        ) : entry.type === 'file' ? (
                          <button type="button" className="ghost-btn" style={{ padding: '4px 10px' }} onClick={() => void viewFile(entry.path)}>
                            <Icon name="requests" size={13} /> {entry.name}
                          </button>
                        ) : (
                          <span className="muted">{entry.name}</span>
                        )}
                      </td>
                      <td className="muted">{entry.type}</td>
                      <td className="muted">{entry.type === 'file' ? formatBytes(entry.size) : '—'}</td>
                      <td className="muted">{formatClock(entry.modifiedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {files.entries.length === 0 ? <p className="empty" style={{ margin: 0, padding: '16px 18px' }}>Empty directory.</p> : null}
            </div>
          ) : (
            <div className="skeleton" />
          )}
          {fileContent ? (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <strong className="mono">{fileContent.path}</strong>
                <span className="muted">{formatBytes(fileContent.size)}</span>
                <button type="button" className="ghost-btn" onClick={() => setFileContent(null)}>Close</button>
              </div>
              <pre className="metrics-output">{fileContent.content}</pre>
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel title="Daily maintenance" subtitle="Media orphan cleanup (also schedulable as the `media-cleanup` job in the Jobs tab; disabled by default)">
        <div className="panel-body">
          <p className="empty" style={{ margin: '0 0 12px' }}>
            Deletes storage objects left behind by already-deleted media assets. Always Dry run first — dry run changes nothing.
          </p>
          <div className="metrics-toolbar">
            <input type="number" value={cleanupLimit} onChange={(e) => setCleanupLimit(e.target.value)} placeholder="Limit (1–2000)" aria-label="Cleanup limit" style={{ maxWidth: 180 }} />
            <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', color: 'var(--muted)' }}>
              <input type="checkbox" checked={quarantineMissing} onChange={(e) => setQuarantineMissing(e.target.checked)} />
              Also quarantine active assets whose objects are missing
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="ghost-btn" disabled={maintenanceBusy} onClick={() => void runCleanup(true)}>
              <Icon name="play" size={14} /> Dry run
            </button>
            <button type="button" className="run-btn" disabled={maintenanceBusy} onClick={() => void runCleanup(false)}>
              <Icon name="play" size={14} /> {maintenanceBusy ? 'Running…' : 'Run cleanup'}
            </button>
          </div>
          {cleanupResult ? <pre className="metrics-output" style={{ marginTop: 14 }}>{cleanupResult}</pre> : null}
        </div>
      </Panel>

      <Panel
        title="Storage providers"
        subtitle="Configured upload storage, fallback behavior, failures and quota/full errors"
        action={<span className="chip"><Icon name="server" size={14} /> {data?.storage?.configuredProviders?.length ?? 0} configured</span>}
      >
        <div className="panel-body">
          {data?.storage ? (
            <>
              <div className="kv-list" style={{ marginBottom: 12 }}>
                <div className="kv"><span>Preferred driver</span><strong>{data.storage.preferredDriver}</strong></div>
                <div className="kv"><span>Configured providers</span><strong>{data.storage.configuredProviders.join(', ') || 'none'}</strong></div>
                <div className="kv"><span>Local root</span><strong title={data.storage.localRoot}>{data.storage.localRoot}</strong></div>
              </div>
              <div className="check-list">
                {data.storage.providers.map((p) => {
                  const hasQuota = (data.storage?.recentFailures || []).some((f) => f.driver === p.driver && /full|quota|insufficient|ENOSPC/i.test(f.message || ''));
                  const state = !p.configured ? 'unavailable' : p.failures > 0 && !p.available ? 'degraded' : 'ok';
                  return (
                    <div className="check-row" key={p.driver}>
                      <span className={`status-badge ${state === 'ok' ? 'passed' : 'failed'}`}>{state}</span>
                      <strong>{p.driver}{hasQuota ? ' (quota/full)' : ''}</strong>
                      <span className="check-detail" title={p.lastError || ''}>
                        configured={String(p.configured)} available={String(p.available)} successes={p.successes} failures={p.failures}
                        {p.limits ? ` | rps=${p.limits.rps} conc=${p.limits.concurrency} retries=${p.limits.maxRetries}` : ''}
                        {p.lastError ? ` | last error: ${p.lastError}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
              {data.storage.recentFailures?.length ? (
                <div style={{ marginTop: 12 }}>
                  <div className="stat-label" style={{ marginBottom: 8 }}>Recent storage failures</div>
                  <div className="check-list">
                    {data.storage.recentFailures.slice().reverse().slice(0, 10).map((f, i) => (
                      <div className="check-row" key={`${f.at}-${f.driver}-${i}`}>
                        <span className="status-badge failed">{f.driver}</span>
                        <strong>{f.operation}</strong>
                        <span className="check-detail" title={f.message}>{new Date(f.at).toLocaleString()} — {f.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <p className="empty" style={{ marginTop: 12 }}>No recent storage failures.</p>}
            </>
          ) : <div className="skeleton" />}
        </div>
      </Panel>

      <Panel title="Key dependencies" subtitle="Versions installed on the server">
        <div className="panel-body">
          {entries.length ? (
            <div className="chips">
              {entries.map(([name, version]) => (
                <span className="method-chip" key={name}>
                  <strong>{name}</strong> <span>{version}</span>
                </span>
              ))}
            </div>
          ) : (
            <p className="empty">Dependency versions are unavailable.</p>
          )}
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub server utilities · read-only diagnostics</span>
        <span>
          Endpoint: <code>GET /api/v1/monitor/utilities/health</code>
        </span>
      </footer>
    </main>
  );
}
