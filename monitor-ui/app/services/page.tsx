'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { Icon, Panel, StatCard, type Tone } from '../components/ui';

type Service = {
  id: string; name: string; slug: string; runtime: string; enabled: boolean; host?: string | null;
  working_directory?: string | null; service_name?: string | null; command?: string | null;
  port?: number | null; health_url?: string | null; start_command?: string | null; stop_command?: string | null;
  restart_command?: string | null; kill_command?: string | null; log_command?: string | null; tags?: string[]; updated_at?: string;
  config?: { dependsOn?: string[] };
};

type ActionResult = { ok: boolean; exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number; command: string; action: string };

type ServiceForm = {
  name: string; slug: string; runtime: string; enabled: boolean; host: string;
  working_directory: string; service_name: string; command: string; port: string;
  health_url: string; start_command: string; stop_command: string; restart_command: string;
  kill_command: string; log_command: string; tags: string; depends_on: string;
};

const RUNTIMES = ['pm2', 'systemd', 'docker', 'windows-service', 'kubernetes', 'remote-agent'] as const;
const emptyForm: ServiceForm = { name: '', slug: '', runtime: 'pm2', enabled: true, host: '', working_directory: '', service_name: '', command: '', port: '', health_url: '', start_command: '', stop_command: '', restart_command: '', kill_command: '', log_command: '', tags: '', depends_on: '' };

export default function ServicesPage() {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<ServiceForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [output, setOutput] = useState<Record<string, ActionResult | null>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monitorFetch('/monitor/services', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || `Failed (${res.status})`);
      setServices(Array.isArray(data) ? data : (data.services || []));
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load services'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setBusy('save'); setMsg(null);
    try {
      const payload: Record<string, unknown> = { ...form, port: form.port === '' ? null : Number(form.port), tags_json: form.tags ? form.tags.split(',').map((s: string) => s.trim()).filter(Boolean) : [], config_json: { dependsOn: form.depends_on ? form.depends_on.split(',').map((s: string) => s.trim()).filter(Boolean) : [] } };
      delete payload.tags; delete payload.depends_on;
      const url = editingId ? `/monitor/services/${encodeURIComponent(editingId)}` : '/monitor/services';
      const method = editingId ? 'PATCH' : 'POST';
      const res = await monitorFetch(url, { method, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Save failed (${res.status})`);
      setMsg(editingId ? 'Service updated.' : 'Service created.');
      setForm(emptyForm); setEditingId(null);
      await load();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Save failed'); }
    finally { setBusy(null); }
  };

  const edit = (s: Service) => {
    setEditingId(s.id);
    setForm({ name: s.name, slug: s.slug, runtime: s.runtime, enabled: s.enabled, host: s.host || '', working_directory: s.working_directory || '', service_name: s.service_name || '', command: s.command || '', port: s.port != null ? String(s.port) : '', health_url: s.health_url || '', start_command: s.start_command || '', stop_command: s.stop_command || '', restart_command: s.restart_command || '', kill_command: s.kill_command || '', log_command: s.log_command || '', tags: (s.tags || []).join(', '), depends_on: (s.config?.dependsOn || []).join(', ') });
  };

  const remove = async (id: string) => {
    if (!confirm('Delete this service entry?')) return;
    setBusy(id); setMsg(null);
    try {
      const res = await monitorFetch(`/monitor/services/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Delete failed (${res.status})`);
      setMsg('Service deleted.'); await load();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Delete failed'); }
    finally { setBusy(null); }
  };

  const act = async (id: string, action: 'status' | 'start' | 'stop' | 'restart' | 'kill' | 'logs' | 'ports' | 'health' | 'restart-with-dependencies', dryRun = false) => {
    if (!dryRun && (action === 'kill' || action === 'stop' || action === 'restart' || action === 'restart-with-dependencies') && !confirm(`Are you sure you want to ${action} this service?`)) return;
    setBusy(`${id}:${action}${dryRun ? ':dry' : ''}`); setMsg(null);
    try {
      const res = await monitorFetch(`/monitor/services/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify({ dryRun }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `${action} failed (${res.status})`);
      setOutput((p) => ({ ...p, [id]: data }));
      setMsg(`${dryRun ? 'Dry run' : action} completed for service.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : `${action} failed`); }
    finally { setBusy(null); }
  };

  const tone: Tone = error ? 'bad' : 'good';

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="server" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Services</span></h1>
            <p>Managed service controls (pm2 / systemd / docker / Windows services)</p>
          </div>
        </div>
        <div className="topbar-actions">
          <div className={`pill ${tone}`}><span className="dot" />{loading ? 'Loading…' : error ? 'Error' : 'Ready'}</div>
          <button type="button" className="btn-secondary" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={15} /><span>Refresh</span></button>
        </div>
      </header>

      <MonitorNav active="services" />

      <section className="stats-grid">
        <StatCard label="Registered services" value={String(services.length)} icon="server" tone="info" />
        <StatCard label="Enabled" value={String(services.filter((s) => s.enabled).length)} icon="check" tone="good" />
        <StatCard label="Runtimes" value={Array.from(new Set(services.map((s) => s.runtime))).join(', ') || '-'} icon="activity" tone="neutral" />
        <StatCard label="Mode" value="Phase 2 (controls + health/logs/ports)" icon="settings" tone="warn" />
      </section>

      {msg ? <div className="alert info"><Icon name="check" size={16} /><span>{msg}</span></div> : null}
      {error ? <div className="alert bad"><Icon name="alert" size={16} /><span>{error}</span></div> : null}

      <Panel title={editingId ? 'Edit service' : 'Register service'} subtitle="System-admin controlled. Commands/actions are audited."
        action={editingId ? <button className="btn-secondary" onClick={() => { setEditingId(null); setForm(emptyForm); }}>Cancel edit</button> : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Slug (optional)<input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} /></label>
          <label>Runtime<select value={form.runtime} onChange={(e) => setForm({ ...form, runtime: e.target.value })}>{RUNTIMES.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          <label>Service name / unit / container<input value={form.service_name} onChange={(e) => setForm({ ...form, service_name: e.target.value })} placeholder="e.g. dukaanhub-api / nginx / my-container" /></label>
          <label>Working directory<input value={form.working_directory} onChange={(e) => setForm({ ...form, working_directory: e.target.value })} /></label>
          <label>Port<input value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} /></label>
          <label>Health URL<input value={form.health_url} onChange={(e) => setForm({ ...form, health_url: e.target.value })} placeholder="https://..." /></label>
          <label>Tags (comma-separated)<input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></label>
          <label>Depends on (service slugs/ids)<input value={form.depends_on} onChange={(e) => setForm({ ...form, depends_on: e.target.value })} placeholder="db, redis" /></label>
          <label style={{ gridColumn: '1 / -1' }}>Start command override<input value={form.start_command} onChange={(e) => setForm({ ...form, start_command: e.target.value })} placeholder="Optional custom command" /></label>
          <label style={{ gridColumn: '1 / -1' }}>Stop command override<input value={form.stop_command} onChange={(e) => setForm({ ...form, stop_command: e.target.value })} /></label>
          <label style={{ gridColumn: '1 / -1' }}>Restart command override<input value={form.restart_command} onChange={(e) => setForm({ ...form, restart_command: e.target.value })} /></label>
          <label style={{ gridColumn: '1 / -1' }}>Kill command override<input value={form.kill_command} onChange={(e) => setForm({ ...form, kill_command: e.target.value })} /></label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled</label>
          <button className="btn-primary" onClick={() => void save()} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : (editingId ? 'Update service' : 'Add service')}</button>
        </div>
      </Panel>

      <Panel title="Services" subtitle="Start/stop/restart/kill uses the configured runtime adapter or command override.">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Runtime</th><th>Target</th><th>Port</th><th>Enabled</th><th>Actions</th></tr></thead>
            <tbody>
              {services.map((s) => {
                const out = output[s.id];
                return (
                  <tr key={s.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{s.name}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{s.slug}{s.health_url ? ` · ${s.health_url}` : ''}{(s.config?.dependsOn?.length ? ` · deps: ${s.config.dependsOn.join(',')}` : '')}</div>
                      {out ? <pre style={{ marginTop: 8, whiteSpace: 'pre-wrap', fontSize: 12, maxWidth: 520 }}>{`$ ${out.command}\n${out.stdout || ''}${out.stderr ? `\nSTDERR:\n${out.stderr}` : ''}\n[exit=${out.exitCode} ok=${out.ok} ${out.durationMs}ms]`}</pre> : null}
                    </td>
                    <td>{s.runtime}</td>
                    <td><div>{s.service_name || '-'}</div><div className="muted" style={{ fontSize: 12 }}>{s.host || ''}</div></td>
                    <td>{s.port ?? '-'}</td>
                    <td>{s.enabled ? 'yes' : 'no'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {(['status','health','logs','ports','start','stop','restart','restart-with-dependencies','kill'] as const).map((a) => (
                          <button key={a} className={a === 'start' ? 'btn-primary' : 'btn-secondary'} disabled={busy === `${s.id}:${a}`} onClick={() => void act(s.id, a)}>{busy === `${s.id}:${a}` ? '...' : a}</button>
                        ))}
                        <button className="btn-secondary" disabled={busy === `${s.id}:restart:dry`} onClick={() => void act(s.id, 'restart', true)}>dry-run restart</button>
                        <button className="btn-secondary" onClick={() => edit(s)}>Edit</button>
                        <button className="btn-secondary" onClick={() => void remove(s.id)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!services.length && !loading ? <tr><td colSpan={6} className="muted">No services registered yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Panel>
    </main>
  );
}
