'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { formatClock, Icon, Panel, StatCard, type Tone } from '../components/ui';

const REFRESH_INTERVAL_MS = 10000;

type JobRun = { ok?: boolean; skipped?: boolean; reason?: string; trigger?: string; startedAt?: string; finishedAt?: string; tookMs?: number; error?: string; data?: unknown };
type JobStatus = {
  id: string; name: string; description?: string; enabled: boolean; scheduleType: string; dailyAt?: string | null; intervalMinutes?: number | null;
  timeoutMs: number; maxRetries: number; retryDelayMs: number; rateLimitPerMinute: number; nextRunAt: string | null; inFlight: boolean;
  lastRun: JobRun | null; history?: JobRun[]; totalRuns: number; totalFailures: number; totalSkipped: number;
};

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, Record<string, string | number | boolean>>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monitorFetch('/monitor/jobs', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || `Jobs endpoint returned ${res.status}`);
      setJobs(data.jobs || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load jobs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); const t = window.setInterval(() => void load(), REFRESH_INTERVAL_MS); return () => window.clearInterval(t); }, [load]);

  const runJob = async (id: string) => {
    setBusy(id); setMsg(null);
    try {
      const res = await monitorFetch(`/monitor/jobs/${encodeURIComponent(id)}/run`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Run failed (${res.status})`);
      setMsg(`${id}: ${data.ok ? 'completed successfully' : (data.skipped ? 'skipped' : 'failed')}${data.error ? ` — ${data.error}` : ''}`);
      await load();
    } catch (err) { setMsg(err instanceof Error ? err.message : 'Run failed'); }
    finally { setBusy(null); }
  };

  const saveConfig = async (id: string) => {
    setBusy(id); setMsg(null);
    try {
      const body = edit[id] || {};
      const res = await monitorFetch(`/monitor/jobs/${encodeURIComponent(id)}/config`, { method: 'PATCH', body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Config update failed (${res.status})`);
      setMsg(`Configuration saved for ${id}.`);
      setEdit((p) => ({ ...p, [id]: {} }));
      await load();
    } catch (err) { setMsg(err instanceof Error ? err.message : 'Config update failed'); }
    finally { setBusy(null); }
  };

  const setField = (id: string, key: string, value: string | number | boolean) => setEdit((p) => ({ ...p, [id]: { ...(p[id] || {}), [key]: value } }));

  const okCount = jobs.filter((j) => j.lastRun?.ok).length;
  const failCount = jobs.filter((j) => j.lastRun && !j.lastRun.ok && !j.lastRun.skipped).length;
  const tone: Tone = failCount > 0 ? 'warn' : jobs.length ? 'good' : 'neutral';

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="jobs" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Jobs</span></h1>
            <p>Scheduled jobs, syncs, retries, rate limits, and manual runs</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${tone}`}><span className="live-dot" />{jobs.length} job{jobs.length === 1 ? '' : 's'}</span>
          <button type="button" onClick={() => void load()} disabled={loading} className="refresh-btn" aria-label="Refresh now">
            <Icon name="refresh" size={16} /><span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      <MonitorNav active="jobs" />

      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Issue:</strong> {error}</span></div> : null}
      {msg ? <div className="banner banner-info"><Icon name="activity" size={18} /><span>{msg}</span></div> : null}

      <section className="stat-grid" aria-label="Jobs metrics">
        <StatCard label="Registered jobs" value={String(jobs.length)} sub="Generalized scheduler" tone="info" icon="jobs" />
        <StatCard label="Last run OK" value={String(okCount)} sub="Jobs with last successful run" tone={okCount ? 'good' : 'neutral'} icon="check" />
        <StatCard label="Last run failed" value={String(failCount)} sub="Needs attention" tone={failCount ? 'bad' : 'good'} icon="alert" />
      </section>

      {jobs.map((job) => {
        const e = edit[job.id] || {};
        const last = job.lastRun;
        const lastTone = !last ? 'muted' : last.ok ? 'badge-good' : (last.skipped ? 'badge-warn' : 'badge-bad');
        return (
          <Panel
            key={job.id}
            title={job.name}
            subtitle={job.description || job.id}
            action={
              <div className="panel-action-row">
                <span className={`status-badge ${job.enabled ? 'passed' : 'skipped'}`}>{job.enabled ? 'enabled' : 'disabled'}</span>
                <button type="button" className="refresh-btn" onClick={() => void runJob(job.id)} disabled={busy === job.id}>
                  <Icon name="play" size={14} /><span>{busy === job.id ? 'Running...' : 'Run now'}</span>
                </button>
              </div>
            }
          >
            <div className="panel-body">
              <div className="kv-grid kv-list">
                <div className="kv"><span>Job ID</span><strong className="mono">{job.id}</strong></div>
                <div className="kv"><span>Status</span><strong className={job.enabled ? 'badge-good' : 'badge-warn'}>{job.enabled ? 'Enabled' : 'Disabled'}</strong></div>
                <div className="kv"><span>Schedule</span><strong>{job.scheduleType}{job.dailyAt ? ` @ ${job.dailyAt}` : ''}{job.scheduleType === 'interval' && job.intervalMinutes ? ` (every ${job.intervalMinutes} min)` : ''}</strong></div>
                <div className="kv"><span>Next run</span><strong>{job.nextRunAt ? formatClock(job.nextRunAt) : 'Not scheduled'}</strong></div>
                <div className="kv"><span>In flight</span><strong>{job.inFlight ? 'Yes' : 'No'}</strong></div>
                <div className="kv"><span>Runs / Failures / Skipped</span><strong>{job.totalRuns} / {job.totalFailures} / {job.totalSkipped}</strong></div>
                <div className="kv"><span>Retries / Timeout</span><strong>{job.maxRetries} retries · {job.retryDelayMs}ms delay · {job.timeoutMs}ms timeout</strong></div>
                <div className="kv"><span>Manual rate limit</span><strong>{job.rateLimitPerMinute}/minute</strong></div>
                <div className="kv"><span>Last run</span><strong className={lastTone}>{last?.finishedAt ? `${last.ok ? 'OK' : (last.skipped ? 'Skipped' : 'Failed')} · ${formatClock(last.finishedAt)} · ${last.tookMs ?? 0}ms · ${last.trigger || '-'}` : 'Not run yet'}</strong></div>
                <div className="kv"><span>Last error</span><strong className={last?.error ? 'badge-bad' : ''}>{last?.error || '-'}</strong></div>
              </div>

              {last?.data ? (
                <div className="subsection">
                  <div className="section-title">Last result</div>
                  <pre className="metrics-output" style={{ margin: 0, maxHeight: 180, overflow: 'auto' }}>{JSON.stringify(last.data, null, 2)}</pre>
                </div>
              ) : null}

              <div className="subsection">
                <div className="section-title">Configuration</div>
                <div className="form-grid">
                  <label className="form-field"><span>Enabled</span>
                    <select value={String(e.enabled ?? job.enabled)} onChange={(ev) => setField(job.id, 'enabled', ev.target.value === 'true')}>
                      <option value="true">true</option><option value="false">false</option>
                    </select>
                  </label>
                  <label className="form-field"><span>Schedule type</span>
                    <select value={String(e.scheduleType ?? job.scheduleType)} onChange={(ev) => setField(job.id, 'scheduleType', ev.target.value)}>
                      <option value="daily">daily</option><option value="interval">interval</option><option value="manual">manual</option>
                    </select>
                  </label>
                  <label className="form-field"><span>Daily hour (0-23)</span>
                    <input type="number" min={0} max={23} value={Number(e.dailyHour ?? Number((job.dailyAt || '00:00').split(':')[0]))} onChange={(ev) => setField(job.id, 'dailyHour', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Daily minute (0-59)</span>
                    <input type="number" min={0} max={59} value={Number(e.dailyMinute ?? Number((job.dailyAt || '00:00').split(':')[1]))} onChange={(ev) => setField(job.id, 'dailyMinute', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Interval minutes</span>
                    <input type="number" min={0} value={Number(e.intervalMinutes ?? job.intervalMinutes ?? 0)} onChange={(ev) => setField(job.id, 'intervalMinutes', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Max retries</span>
                    <input type="number" min={0} value={Number(e.maxRetries ?? job.maxRetries)} onChange={(ev) => setField(job.id, 'maxRetries', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Retry delay (ms)</span>
                    <input type="number" min={250} value={Number(e.retryDelayMs ?? job.retryDelayMs)} onChange={(ev) => setField(job.id, 'retryDelayMs', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Timeout (ms)</span>
                    <input type="number" min={1000} value={Number(e.timeoutMs ?? job.timeoutMs)} onChange={(ev) => setField(job.id, 'timeoutMs', Number(ev.target.value))} />
                  </label>
                  <label className="form-field"><span>Rate limit / min</span>
                    <input type="number" min={1} value={Number(e.rateLimitPerMinute ?? job.rateLimitPerMinute)} onChange={(ev) => setField(job.id, 'rateLimitPerMinute', Number(ev.target.value))} />
                  </label>
                </div>
                <div className="form-actions">
                  <button type="button" className="btn-primary" onClick={() => void saveConfig(job.id)} disabled={busy === job.id}>
                    <Icon name="check" size={14} /><span>{busy === job.id ? 'Saving...' : 'Save config'}</span>
                  </button>
                </div>
              </div>

              {job.history?.length ? (
                <div className="subsection">
                  <div className="section-title">Recent runs</div>
                  <div className="table-wrap" style={{ padding: 0 }}>
                    <table className="req-table">
                      <thead><tr><th>Time</th><th>Status</th><th>Trigger</th><th>Duration</th><th>Detail</th></tr></thead>
                      <tbody>
                        {job.history.slice(0, 8).map((h, i) => (
                          <tr key={`${job.id}-h-${i}`}>
                            <td className="muted">{h.startedAt ? formatClock(h.startedAt) : '-'}</td>
                            <td><span className={`status-badge ${h.ok ? 'passed' : (h.skipped ? 'skipped' : 'failed')}`}>{h.ok ? 'ok' : (h.skipped ? 'skipped' : 'failed')}</span></td>
                            <td className="muted">{h.trigger || '-'}</td>
                            <td className="muted">{h.tookMs ?? 0}ms</td>
                            <td className="muted" title={String(h.error || h.reason || '')}>{String(h.error || h.reason || '-')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          </Panel>
        );
      })}

      {!loading && jobs.length === 0 ? (
        <Panel title="No jobs registered" subtitle="Jobs will appear when modules register them">
          <div className="panel-body"><p className="muted" style={{ margin: 0 }}>No jobs registered yet.</p></div>
        </Panel>
      ) : null}
    </main>
  );
}