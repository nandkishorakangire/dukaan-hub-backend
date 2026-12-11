'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { Icon, Panel } from '../components/ui';
import { monitorFetch } from '../lib/monitor-auth';

interface ShellInfo { id: string; label: string; executable: string; available: boolean; resolvedPath: string | null; }
interface ShellEnvResponse {
  enabled: boolean; mode?: 'full' | 'allowlist'; allowedCommandPrefixes?: string[]; platform: string; arch: string;
  cwd: string; defaultShell: string; shells: ShellInfo[]; limits: { timeoutMs: number; maxOutputKb: number }; warning: string;
}
interface SessionStart { sessionId: string; shell: string; cwd: string; pid: number | null; }
interface SessionRead { sessionId: string; shell: string; cwd: string; closed: boolean; exitCode: number | null; signal: string | null; cursor: number; nextCursor: number; output: string; }

export default function ShellPage() {
  const [env, setEnv] = useState<ShellEnvResponse | null>(null);
  const [shell, setShell] = useState('');
  const [cwd, setCwd] = useState('');
  const [session, setSession] = useState<SessionStart | null>(null);
  const [output, setOutput] = useState('');
  const [input, setInput] = useState('');
  const [cursor, setCursor] = useState(0);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingEnv, setLoadingEnv] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const outRef = useRef<HTMLPreElement | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadEnv = useCallback(async () => {
    setLoadingEnv(true);
    setError(null);
    try {
      const res = await monitorFetch('/monitor/shell/env');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Failed to load shell env (${res.status})`);
      const data = body as ShellEnvResponse;
      setEnv(data);
      if (!shell && data.defaultShell) setShell(data.defaultShell);
      if (!cwd && data.cwd) setCwd(data.cwd);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shell environment');
    } finally { setLoadingEnv(false); }
  }, [shell, cwd]);

  useEffect(() => { void loadEnv(); }, [loadEnv]);

  const stopPolling = useCallback(() => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } }, []);

  const readOutput = useCallback(async (sid: string, cur: number) => {
    const res = await monitorFetch(`/monitor/shell/sessions/${encodeURIComponent(sid)}/output?cursor=${cur}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.message || `Failed to read output (${res.status})`);
    const data = body as SessionRead;
    if (data.output) setOutput((prev) => prev + data.output);
    setCursor(data.nextCursor);
    setClosed(data.closed);
    if (data.closed) stopPolling();
  }, [stopPolling]);

  useEffect(() => {
    if (!session?.sessionId) return;
    stopPolling();
    pollRef.current = setInterval(() => { void readOutput(session.sessionId, cursor).catch(() => {}); }, 1000);
    return stopPolling;
  }, [session?.sessionId, cursor, readOutput, stopPolling]);

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [output]);

  async function copyText(label: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied((v) => (v === label ? null : v)), 1200); }
    catch { setError('Unable to copy to clipboard'); }
  }

  async function startSession() {
    setStarting(true); setError(null); setOutput(''); setCursor(0); setClosed(false);
    try {
      const res = await monitorFetch('/monitor/shell/sessions', { method: 'POST', body: JSON.stringify({ shell, cwd: cwd || undefined }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Failed to start session (${res.status})`);
      const s = body as SessionStart;
      setSession(s);
      setOutput(`[session started] shell=${s.shell} pid=${s.pid ?? 'n/a'} cwd=${s.cwd}\n`);
      // initial read
      setTimeout(() => { void readOutput(s.sessionId, 0).catch(() => {}); }, 300);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to start session'); }
    finally { setStarting(false); }
  }

  async function sendInput() {
    if (!session || closed) return;
    const text = input;
    if (!text) return;
    setSending(true); setError(null);
    try {
      const res = await monitorFetch(`/monitor/shell/sessions/${encodeURIComponent(session.sessionId)}/input`, { method: 'POST', body: JSON.stringify({ input: text.endsWith('\n') ? text : `${text}\n` }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Failed to send input (${res.status})`);
      setInput('');
      setTimeout(() => { void readOutput(session.sessionId, cursor).catch(() => {}); }, 200);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to send input'); }
    finally { setSending(false); }
  }

  async function stopSession() {
    if (!session) return;
    try {
      await monitorFetch(`/monitor/shell/sessions/${encodeURIComponent(session.sessionId)}`, { method: 'DELETE' });
      setClosed(true);
      stopPolling();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to stop session'); }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="terminal" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Shell</span></h1>
            <p>Persistent server shell session (env-gated, audited)</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${env?.enabled ? 'warn' : 'neutral'}`}>
            <span className="live-dot" />
            {env ? (env.enabled ? 'Shell enabled' : 'Shell disabled') : 'Loading...'}
          </span>
          <button type="button" className="refresh-btn" onClick={() => void loadEnv()} disabled={loadingEnv}>
            <Icon name="refresh" size={16} /><span>{loadingEnv ? 'Loading...' : 'Refresh env'}</span>
          </button>
        </div>
      </header>

      <MonitorNav active="shell" />
      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Shell error:</strong> {error}</span></div> : null}
      <div className="banner banner-warn">
        <Icon name="alert" size={18} />
        <span><strong>High risk / serverless note:</strong> persistent sessions run as server processes. On Vercel they may reset on cold start/instance change (you accepted this). Use VPS for reliable long-lived PTY sessions.</span>
      </div>

      <Panel title="Terminal session" subtitle="Start a persistent shell process, send commands, and keep the same directory/state"
        action={session ? <span className={`status-badge ${closed ? 'failed' : 'passed'}`}>{closed ? 'closed' : 'active'}</span> : undefined}>
        <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
          <div className="form-grid">
            <label className="form-field">
              <span>Shell / CLI</span>
              <select value={shell} onChange={(e) => setShell(e.target.value)} aria-label="Shell" disabled={!!session && !closed}>
                <option value="">Select shell...</option>
                {(env?.shells ?? []).map((s) => (<option key={s.id} value={s.id} disabled={!s.available}>{s.label}{s.available ? '' : ' (not available)'}</option>))}
              </select>
            </label>
            <label className="form-field">
              <span>Working directory (session start)</span>
              <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={env?.cwd || 'Server cwd'} aria-label="Working directory" disabled={!!session && !closed} />
            </label>
            <div className="form-field">
              <span>Session</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!session || closed ? (
                  <button type="button" className="btn-primary" onClick={() => void startSession()} disabled={starting || !shell}>
                    <Icon name="play" size={14} /><span>{starting ? 'Starting...' : 'Start session'}</span>
                  </button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={() => void stopSession()}>
                    <span>Stop session</span>
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => { setSession(null); setOutput(''); setCursor(0); setClosed(false); stopPolling(); }}>
                  <span>New session</span>
                </button>
              </div>
            </div>
          </div>

          {session ? <p className="muted" style={{ margin: 0 }}>Session: <code>{session.sessionId}</code> · Shell: <code>{session.shell}</code> · PID: <code>{String(session.pid ?? 'n/a')}</code> · CWD at start: <code>{session.cwd}</code></p> : <p className="muted" style={{ margin: 0 }}>Start a session to keep shell state (like <code>cd</code>) across commands.</p>}

          <label className="form-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span>Input (sent to the same running shell)</span>
              <button type="button" className="btn-secondary" onClick={() => void copyText('input', input)} disabled={!input} style={{ padding: '4px 8px', fontSize: 12 }}>
                <span>{copied === 'input' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              rows={3}
              className="mono"
              placeholder={shell === 'node' ? "console.log(process.cwd())" : "pwd\nls\ncd /var/task && pwd"}
              disabled={!session || closed}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && session && !closed && input) {
                  e.preventDefault();
                  void sendInput();
                }
              }}
            />
          </label>

          <div className="form-actions" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn-primary" onClick={() => void sendInput()} disabled={!session || closed || sending || !input}>
                <Icon name="play" size={14} /><span>{sending ? 'Sending...' : 'Send input'}</span>
              </button>
              <span className="muted">Ctrl/Cmd + Enter to send. A newline is added automatically.</span>
            </div>
            <span className="muted">This is a persistent process session (not per-command).</span>
          </div>

          <div>
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span>Terminal output</span>
              <button type="button" className="btn-secondary" onClick={() => void copyText('output', output)} disabled={!output} style={{ padding: '4px 8px', fontSize: 12 }}>
                <span>{copied === 'output' ? 'Copied' : 'Copy output'}</span>
              </button>
            </div>
            <pre ref={outRef} className="metrics-output mono" style={{ minHeight: 220, maxHeight: 420, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{output || '(no output yet)'}</pre>
          </div>
        </div>
      </Panel>

      {env ? (
        <Panel title="Available environments" subtitle="Detected on the server">
          <div className="panel-body">
            <details>
              <summary className="muted" style={{ cursor: 'pointer' }}>Show detected shells/CLIs</summary>
              <div className="check-list" style={{ marginTop: 12 }}>
                {env.shells.map((s) => (
                  <div className="check-row" key={s.id}>
                    <span className={`status-badge ${s.available ? 'passed' : 'failed'}`}>{s.available ? 'available' : 'missing'}</span>
                    <strong>{s.label}</strong>
                    <span className="check-detail" title={s.resolvedPath || ''}>{s.resolvedPath || s.executable}</span>
                  </div>
                ))}
              </div>
            </details>
          </div>
        </Panel>
      ) : null}

      <footer className="footer">
        <span>DukaanHub server shell · persistent session · system-admin only, env-gated, audited</span>
        <span>Endpoints: <code>/api/v1/monitor/shell/sessions</code></span>
      </footer>
    </main>
  );
}
