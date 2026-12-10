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
      setMsg(`Job ${id}: ${data.ok ? 'ok' : (data.skipped ? 'skipped' : 'failed')}${data.error ? ` - ${data.error}` : ''}`);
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
      setMsg(`Updated config for ${id}`);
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
          <span className="brand-mark"><Icon name="pulse" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Jobs</span></h1>
            <p>Scheduled jobs, syncs, retries, rate limits, and manual runs (generalized job system)</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${tone}`}><span className="live-dot" />{jobs.length} jobs</span>
          <button type="button" onClick={() => void load()} disabled={loading} className="refresh-btn" aria-label="Refresh now">
            <Icon name="refresh" size={16} /><span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      <MonitorNav active="jobs" />

      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Issue:</strong> {error}</span></div> : null}
      {msg ? <div className="banner"><Icon name="activity" size={18} /><span>{msg}</span></div> : null}

      <section className="stat-grid" aria-label="Jobs metrics">
        <StatCard label="Registered jobs" value={String(jobs.length)} sub="Generalized scheduler" tone="info" icon="pulse" />
        <StatCard label="Last run OK" value={String(okCount)} sub="Jobs with last successful run" tone={okCount ? 'good' : 'neutral'} icon="check" />
        <StatCard label="Last run failed" value={String(failCount)} sub="Needs attention" tone={failCount ? 'bad' : 'good'} icon="alert" />
      </section>

      {jobs.map((job) => {
        const e = edit[job.id] || {};
        return (
          <Panel key={job.id} title={job.name} subtitle={`${job.id} — ${job.description || ''}`}>
            <div className="panel-body kv-list">
              <div className="kv"><span>Enabled</span><strong style={{ color: job.enabled ? 'var(--good, #34d399)' : 'var(--warn, #fbbf24)' }}>{String(job.enabled)}</strong></div>
              <div className="kv"><span>Schedule</span><strong>{job.scheduleType}{job.dailyAt ? ` @ ${job.dailyAt}` : ''}{job.intervalMinutes ? ` (${job.intervalMinutes} min)` : ''}</strong></div>
              <div className="kv"><span>Next run</span><strong>{job.nextRunAt ? formatClock(job.nextRunAt) : '-'}</strong></div>
              <div className="kv"><span>In flight</span><strong>{job.inFlight ? 'yes' : 'no'}</strong></div>
              <div className="kv"><span>Runs / failures / skipped</span><strong>{job.totalRuns} / {job.totalFailures} / {job.totalSkipped}</strong></div>
              <div className="kv"><span>Retries / timeout</span><strong>{job.maxRetries} retries, {job.retryDelayMs}ms delay, {job.timeoutMs}ms timeout</strong></div>
              <div className="kv"><span>Rate limit</span><strong>{job.rateLimitPerMinute}/minute (manual)</strong></div>
              <div className="kv"><span>Last run</span><strong>{job.lastRun?.finishedAt ? `${job.lastRun.ok ? 'ok' : (job.lastRun.skipped ? 'skipped' : 'failed')} @ ${formatClock(job.lastRun.finishedAt)} (${job.lastRun.tookMs ?? 0}ms, ${job.lastRun.trigger})` : '-'}</strong></div>
              {job.lastRun?.error ? <div className="kv"><span>Last error</span><strong>{job.lastRun.error}</strong></div> : null}
              {job.lastRun?.data ? <div className="kv"><span>Last result</span><strong style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(job.lastRun.data)}</strong></div> : null}
              {job.history?.length ? (
                <div className="kv" style={{ alignItems: 'flex-start' }}>
                  <span>Recent runs</span>
                  <strong style={{ whiteSpace: 'pre-wrap' }}>{job.history.slice(0, 8).map((h: Record<string, unknown>) => `${String(h.startedAt || '')} | ${h.ok ? 'ok' : (h.skipped ? 'skipped' : 'failed')} | ${String(h.trigger || '')} | ${String(h.tookMs ?? 0)}ms${h.reason ? ` | ${String(h.reason)}` : ''}${h.error ? ` | ${String(h.error)}` : ''}`).join('\n')}</strong>
                </div>
              ) : null}

              <div className="divider" style={{ margin: '10px 0' }} />
              <div className="kv"><span>Run now</span><strong><button type="button" className="refresh-btn" onClick={() => void runJob(job.id)} disabled={busy === job.id}><Icon name="refresh" size={14} /><span>{busy === job.id ? 'Running...' : 'Run now'}</span></button></strong></div>

              <div className="kv"><span>Config (runtime)</span><strong>Patch & apply</strong></div>
              <div className="kv"><span>Enabled</span><strong><select value={String(e.enabled ?? job.enabled)} onChange={(ev) => setField(job.id, 'enabled', ev.target.value === 'true')}><option value="true">true</option><option value="false">false</option></select></strong></div>
              <div className="kv"><span>Schedule type</span><strong><select value={String(e.scheduleType ?? job.scheduleType)} onChange={(ev) => setField(job.id, 'scheduleType', ev.target.value)}><option value="daily">daily</option><option value="interval">interval</option><option value="manual">manual</option></select></strong></div>
              <div className="kv"><span>Daily hour/minute</span><strong><input style={{ width: 70 }} type="number" min={0} max={23} value={Number(e.dailyHour ?? Number((job.dailyAt || '00:00').split(':')[0]))} onChange={(ev) => setField(job.id, 'dailyHour', Number(ev.target.value))} /> : <input style={{ width: 70 }} type="number" min={0} max={59} value={Number(e.dailyMinute ?? Number((job.dailyAt || '00:00').split(':')[1]))} onChange={(ev) => setField(job.id, 'dailyMinute', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Interval minutes</span><strong><input style={{ width: 120 }} type="number" min={0} value={Number(e.intervalMinutes ?? job.intervalMinutes ?? 0)} onChange={(ev) => setField(job.id, 'intervalMinutes', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Max retries</span><strong><input style={{ width: 120 }} type="number" min={0} value={Number(e.maxRetries ?? job.maxRetries)} onChange={(ev) => setField(job.id, 'maxRetries', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Retry delay ms</span><strong><input style={{ width: 120 }} type="number" min={250} value={Number(e.retryDelayMs ?? job.retryDelayMs)} onChange={(ev) => setField(job.id, 'retryDelayMs', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Timeout ms</span><strong><input style={{ width: 120 }} type="number" min={1000} value={Number(e.timeoutMs ?? job.timeoutMs)} onChange={(ev) => setField(job.id, 'timeoutMs', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Rate limit / min</span><strong><input style={{ width: 120 }} type="number" min={1} value={Number(e.rateLimitPerMinute ?? job.rateLimitPerMinute)} onChange={(ev) => setField(job.id, 'rateLimitPerMinute', Number(ev.target.value))} /></strong></div>
              <div className="kv"><span>Save</span><strong><button type="button" className="refresh-btn" onClick={() => void saveConfig(job.id)} disabled={busy === job.id}><Icon name="check" size={14} /><span>Save config</span></button></strong></div>
            </div>
          </Panel>
        );
      })}

      {!loading && jobs.length === 0 ? <Panel title="No jobs registered" subtitle="Jobs will appear when modules register them"><div className="panel-body"><p className="muted">No jobs registered yet.</p></div></Panel> : null}
    </main>
  );
}
