'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { formatClock, formatNumber, Icon, MiniBars, Panel, Sparkline, StatCard } from '../components/ui';

interface ActivityLog {
  id: string;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_type: string | null;
  source: string | null;
  request_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
}

interface ActivityResponse {
  data: ActivityLog[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

interface AnalyticsResponse {
  status: string;
  window_hours: number;
  bucket: string;
  series: Array<{ bucket: string; total: number; failures: number; server_errors: number; avg_duration_ms: number }>;
  by_status_class: Array<{ status_class: string; total: number }>;
  top_ips: Array<{ ip: string; total: number; failures: number }>;
  failed_auth_by_ip: Array<{ ip: string; failed_attempts: number }>;
  top_actors: Array<{ actor_id: string | null; actor_name: string | null; actor_type: string | null; total: number; failures: number }>;
  top_actions: Array<{ action: string; total: number; failures: number }>;
  blocked_ips: Array<{ ip: string; reason?: string; blocked_by?: string; blocked_at: string }>;
  alerts: Array<{ level: 'warn' | 'critical'; rule: string; message: string }>;
  rate_limit?: { window_seconds: number; requests_per_window: number; note: string };
}

const LIMIT = 20;

export default function ActivityLogsPage() {
  const [rows, setRows] = useState<ActivityLog[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [meta, setMeta] = useState<ActivityResponse['meta'] | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [actorId, setActorId] = useState('');
  const [actorType, setActorType] = useState('');
  const [action, setAction] = useState('');
  const [source, setSource] = useState('');
  const [requestId, setRequestId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const load = useCallback(
    async (nextPage: number) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(nextPage), limit: String(LIMIT) });
        if (entityType.trim()) params.set('entityType', entityType.trim());
        if (entityId.trim()) params.set('entityId', entityId.trim());
        if (actorId.trim()) params.set('actorId', actorId.trim());
        if (actorType.trim()) params.set('actorType', actorType.trim());
        if (action.trim()) params.set('action', action.trim());
        if (source.trim()) params.set('source', source.trim());
        if (requestId.trim()) params.set('requestId', requestId.trim());
        if (dateFrom) params.set('dateFrom', new Date(dateFrom).toISOString());
        if (dateTo) params.set('dateTo', new Date(`${dateTo}T23:59:59`).toISOString());

        const res = await monitorFetch(`/monitor/activity-logs?${params.toString()}`);
        if (!res.ok) throw new Error(`Activity logs endpoint returned ${res.status}`);
        const body = (await res.json()) as ActivityResponse;
        setRows(body.data ?? []);
        setMeta(body.meta);
        setPage(body.meta.page);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load activity logs');
      } finally {
        setLoading(false);
      }
    },
    [action, actorId, actorType, dateFrom, dateTo, entityId, entityType, requestId, source],
  );

  const loadAnalytics = useCallback(async () => {
    try {
      const res = await monitorFetch('/monitor/analytics?hours=24&bucket=hour');
      if (!res.ok) return;
      setAnalytics((await res.json()) as AnalyticsResponse);
    } catch {
      // Analytics is supplementary; the log table below remains authoritative.
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const failuresOnPage = rows.filter((r) => r.details?.outcome === 'failure').length;
  const totalPages = meta?.totalPages ?? 1;

  const applyFilters = () => {
    void load(1);
    void loadAnalytics();
  };

  const blockedSet = new Set((analytics?.blocked_ips ?? []).map((b) => b.ip));

  const blockIp = async (ip: string) => {
    const reason = window.prompt(`Block IP ${ip}? Reason (recorded in audit log):`, '');
    if (reason === null) return;
    const res = await monitorFetch('/monitor/security/ip-blocklist', {
      method: 'POST',
      body: JSON.stringify({ ip, reason }),
    });
    if (!res.ok) {
      setError(`Could not block ${ip} (status ${res.status}). Blocking requires the system_admin monitor role.`);
      return;
    }
    setError(null);
    await loadAnalytics();
    void load(page);
  };

  const unblockIp = async (ip: string) => {
    const res = await monitorFetch(`/monitor/security/ip-blocklist/${encodeURIComponent(ip)}`, { method: 'DELETE' });
    if (!res.ok) {
      setError(`Could not unblock ${ip} (status ${res.status}). Requires the system_admin monitor role.`);
      return;
    }
    setError(null);
    await loadAnalytics();
    void load(page);
  };

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="activity" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Activity Logs</span>
            </h1>
            <p>Every recorded user, role and system activity — search by entity, actor, action or date for grievance/dispute investigation</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="chip">
            <Icon name="database" size={14} /> audit_logs
          </span>
          <button type="button" onClick={applyFilters} disabled={loading} className="refresh-btn" aria-label="Refresh activity logs">
            <Icon name="refresh" size={16} />
            <span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      <MonitorNav active="activity" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Activity logs issue:</strong> {error}
          </span>
        </div>
      ) : null}

      <section className="stat-grid" aria-label="Activity summary">
        <StatCard label="Matching records" value={meta ? formatNumber(meta.total) : '-'} sub="For current filters" tone="info" icon="activity" />
        <StatCard label="Showing" value={formatNumber(rows.length)} sub={`Page ${page} of ${totalPages}`} tone="info" icon="requests" />
        <StatCard label="Failures on page" value={formatNumber(failuresOnPage)} sub="Outcome = failure" tone={failuresOnPage > 0 ? 'warn' : 'good'} icon="alert" />
      </section>

      {analytics?.alerts?.map((alert) => (
        <div key={alert.rule} className={`banner ${alert.level === 'critical' ? 'banner-error' : 'banner-warn'}`}>
          <Icon name="alert" size={18} />
          <span>
            <strong>{alert.level === 'critical' ? 'Critical alert' : 'Warning alert'}:</strong> {alert.message} ({alert.rule})
          </span>
        </div>
      ))}

      <Panel title="Persistent analytics (24h)" subtitle="Derived from the audit_logs activity trail — survives restarts and serverless cold starts">
        <div className="panel-body" style={{ display: 'grid', gap: 18 }}>
          {analytics ? (
            <>
              <div className="split" style={{ marginBottom: 0 }}>
                <div>
                  <h3 className="sub-title">Requests per hour</h3>
                  {analytics.series.length ? (
                    <Sparkline values={analytics.series.map((s) => s.total)} color="#22d3ee" label="Total requests (oldest → newest)" />
                  ) : (
                    <p className="empty" style={{ margin: 0 }}>No recorded requests in this window yet.</p>
                  )}
                </div>
                <div>
                  <h3 className="sub-title">Failures per hour</h3>
                  {analytics.series.length ? (
                    <Sparkline values={analytics.series.map((s) => s.failures)} color="#fb7185" label="Failed requests (oldest → newest)" />
                  ) : (
                    <p className="empty" style={{ margin: 0 }}>No recorded requests in this window yet.</p>
                  )}
                </div>
              </div>

              <div className="split" style={{ marginBottom: 0 }}>
                <div>
                  <h3 className="sub-title">By status class</h3>
                  {analytics.by_status_class.length ? (
                    <MiniBars
                      items={analytics.by_status_class.map((s) => ({
                        label: s.status_class,
                        value: s.total,
                        color: s.status_class === '2xx' ? '#34d399' : s.status_class === '3xx' ? '#38bdf8' : s.status_class === '4xx' ? '#fbbf24' : '#fb7185',
                      }))}
                    />
                  ) : (
                    <p className="empty" style={{ margin: 0 }}>No status data yet.</p>
                  )}
                </div>
                <div>
                  <h3 className="sub-title">Rate limiting & IP control</h3>
                  <div className="kv-list">
                    <div className="kv"><span>Global limit</span><strong>{analytics.rate_limit ? `${analytics.rate_limit.requests_per_window} req / ${analytics.rate_limit.window_seconds}s` : '-'}</strong></div>
                    <div className="kv"><span>Blocked IPs</span><strong>{analytics.blocked_ips.length}</strong></div>
                    <div className="kv"><span>Note</span><strong>{analytics.rate_limit?.note ?? '—'}</strong></div>
                  </div>
                  {analytics.blocked_ips.length ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      {analytics.blocked_ips.map((b) => (
                        <span key={b.ip} className="method-chip" title={`${b.blocked_at}${b.reason ? ` · ${b.reason}` : ''}`}>
                          <strong>{b.ip}</strong>
                          <button type="button" className="ghost-btn" style={{ padding: '2px 8px' }} onClick={() => void unblockIp(b.ip)}>
                            Unblock
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <div className="skeleton" />
          )}
        </div>
      </Panel>

      <Panel title="Top IPs & failed auth (24h)" subtitle="Block a source IP immediately (system_admin) — the block is persistent and audited">
        <div className="panel-body table-wrap" style={{ padding: 0 }}>
          {analytics?.top_ips?.length ? (
            <table className="req-table">
              <thead><tr><th>IP</th><th>Requests</th><th>Failures</th><th>Failed auth</th><th>Control</th></tr></thead>
              <tbody>
                {analytics.top_ips.map((row) => {
                  const failedAuth = analytics.failed_auth_by_ip.find((f) => f.ip === row.ip)?.failed_attempts ?? 0;
                  const blocked = blockedSet.has(row.ip);
                  return (
                    <tr key={row.ip}>
                      <td className="mono">{row.ip}</td>
                      <td className="muted">{formatNumber(row.total)}</td>
                      <td className="muted">{formatNumber(row.failures)}</td>
                      <td className="muted">{formatNumber(failedAuth)}</td>
                      <td>
                        {blocked ? (
                          <span className="status-badge failed">blocked</span>
                        ) : (
                          <button type="button" className="ghost-btn" style={{ padding: '4px 10px' }} onClick={() => void blockIp(row.ip)}>
                            Block IP
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="empty" style={{ margin: 0, padding: '16px 18px' }}>{analytics ? 'No IP activity recorded in this window yet.' : 'Loading…'}</p>
          )}
        </div>
      </Panel>

      <Panel title="Search activity" subtitle="For example entityType=order and entityId=<order-id> for a dispute timeline">
        <div className="panel-body">
          <div className="metrics-toolbar">
            <input type="text" value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="Entity type (order, payment, dispute, user…)" aria-label="Entity type" />
            <input type="text" value={entityId} onChange={(e) => setEntityId(e.target.value)} placeholder="Entity ID" aria-label="Entity ID" />
            <input type="text" value={actorId} onChange={(e) => setActorId(e.target.value)} placeholder="Actor ID" aria-label="Actor ID" />
            <input type="text" value={actorType} onChange={(e) => setActorType(e.target.value)} placeholder="Actor type (buyer, seller, admin, system…)" aria-label="Actor type" />
            <input type="text" value={action} onChange={(e) => setAction(e.target.value)} placeholder="Action contains (order.status…)" aria-label="Action" />
            <input type="text" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Source (api, webhook, manual…)" aria-label="Source" />
            <input type="text" value={requestId} onChange={(e) => setRequestId(e.target.value)} placeholder="Request ID" aria-label="Request ID" />
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="Date from" />
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="Date to" />
            <button type="button" className="run-btn" onClick={applyFilters} disabled={loading}>
              <Icon name="play" size={14} /> Search
            </button>
          </div>

          <div className="table-wrap">
            {rows.length ? (
              <table className="req-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Entity</th>
                    <th>Source</th>
                    <th>Result</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const outcome = typeof row.details?.outcome === 'string' ? row.details.outcome : null;
                    const statusCode = typeof row.details?.status_code === 'number' ? row.details.status_code : null;
                    return (
                      <tr key={row.id}>
                        <td className="muted">{formatClock(row.created_at)}</td>
                        <td>
                          {row.actor_name || row.actor_id || '—'}
                          {row.actor_type ? <span className="muted"> ({row.actor_type})</span> : null}
                        </td>
                        <td className="mono">{row.action}</td>
                        <td className="path" title={`${row.entity_type}:${row.entity_id ?? ''}`}>
                          {row.entity_type}
                          {row.entity_id ? `: ${row.entity_id}` : ''}
                        </td>
                        <td className="muted">{row.source ?? '-'}</td>
                        <td>
                          {outcome ? (
                            <span className={`status-badge ${outcome === 'success' ? 'passed' : 'failed'}`}>
                              {statusCode ? `${outcome} ${statusCode}` : outcome}
                            </span>
                          ) : (
                            <span className="muted">recorded</span>
                          )}
                        </td>
                        <td>
                          <details>
                            <summary className="muted" style={{ cursor: 'pointer' }}>view</summary>
                            <pre className="mono" style={{ maxWidth: 420, whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '8px 0 0' }}>
                              {row.request_id ? `request: ${row.request_id}\n` : ''}
                              {JSON.stringify(row.details ?? {}, null, 2)}
                            </pre>
                          </details>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="empty" style={{ margin: 0, padding: '16px 18px' }}>
                {loading ? 'Loading activity logs…' : 'No activity records match the current filters.'}
              </p>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14 }}>
            <button type="button" className="ghost-btn" disabled={loading || page <= 1} onClick={() => void load(page - 1)}>
              Previous
            </button>
            <span className="muted">Page {page} of {totalPages}</span>
            <button type="button" className="ghost-btn" disabled={loading || page >= totalPages} onClick={() => void load(page + 1)}>
              Next
            </button>
          </div>
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub activity logs · persistent audit trail for investigation</span>
        <span>
          APIs: <code>GET /api/v1/monitor/activity-logs</code> · <code>GET /api/v1/admin/audit-logs</code> ·{' '}
          <code>/export</code>
        </span>
      </footer>
    </main>
  );
}
