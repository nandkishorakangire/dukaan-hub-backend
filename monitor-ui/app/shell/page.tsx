'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { Icon, Panel } from '../components/ui';
import { monitorFetch } from '../lib/monitor-auth';

interface ShellInfo {
  id: string;
  label: string;
  executable: string;
  available: boolean;
  resolvedPath: string | null;
}

interface ShellEnvResponse {
  enabled: boolean;
  mode?: 'full' | 'allowlist';
  allowedCommandPrefixes?: string[];
  platform: string;
  arch: string;
  cwd: string;
  defaultShell: string;
  shells: ShellInfo[];
  limits: { timeoutMs: number; maxOutputKb: number };
  warning: string;
}

interface ExecResponse {
  ok: boolean;
  shell: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
}

export default function ShellPage() {
  const [env, setEnv] = useState<ShellEnvResponse | null>(null);
  const [shell, setShell] = useState('');
  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(120000);
  const [result, setResult] = useState<ExecResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingEnv, setLoadingEnv] = useState(false);
  const [running, setRunning] = useState(false);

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
      if (data.limits?.timeoutMs) setTimeoutMs(data.limits.timeoutMs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shell environment');
    } finally {
      setLoadingEnv(false);
    }
  }, [shell, cwd]);

  useEffect(() => { void loadEnv(); }, [loadEnv]);

  async function run() {
    if (!command.trim()) { setError('Command is required.'); return; }
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await monitorFetch('/monitor/shell/exec', { method: 'POST', body: JSON.stringify({ shell, command, cwd: cwd || undefined, timeoutMs }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Command failed (${res.status})`);
      setResult(body as ExecResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute command');
    } finally {
      setRunning(false);
    }
  }

  const selectedShell = env?.shells.find((s) => s.id === shell);
  const commandPlaceholder = shell === 'node'
    ? "console.log(process.cwd())"
    : shell === 'python'
      ? "print('hello')"
      : "pwd";

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="terminal" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Shell</span></h1>
            <p>System-admin shell access (env-gated, audited)</p>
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
        <span><strong>High risk:</strong> commands run on the server with app process privileges. Access requires monitor login (system-admin role) and <code>MONITOR_SHELL_ENABLED=true</code>.</span>
      </div>

      <Panel
        title="Terminal"
        subtitle="Run a command and see output in one place"
        action={result ? <span className={`status-badge ${result.ok ? 'passed' : 'failed'}`}>{result.ok ? 'ok' : `exit ${result.exitCode ?? 'null'}`}</span> : undefined}
      >
        <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
          <div className="form-grid">
            <label className="form-field">
              <span>Shell / CLI</span>
              <select value={shell} onChange={(e) => setShell(e.target.value)} aria-label="Shell">
                <option value="">Select shell...</option>
                {(env?.shells ?? []).map((s) => (
                  <option key={s.id} value={s.id} disabled={!s.available}>
                    {s.label}{s.available ? '' : ' (not available)'}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>Working directory</span>
              <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={env?.cwd || 'Server cwd'} aria-label="Working directory" />
            </label>
            <label className="form-field">
              <span>Timeout (ms)</span>
              <input type="number" min={1000} max={env?.limits.timeoutMs ?? 600000} value={timeoutMs} onChange={(e) => setTimeoutMs(Number(e.target.value) || 120000)} aria-label="Timeout ms" />
            </label>
          </div>

          <label className="form-field">
            <span>Command</span>
            <textarea
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              rows={5}
              placeholder={commandPlaceholder}
              aria-label="Command"
              className="mono"
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !running && shell && command.trim()) {
                  e.preventDefault();
                  void run();
                }
              }}
            />
          </label>

          <div className="form-actions" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="btn-primary" onClick={() => void run()} disabled={running || !shell || !command.trim()}>
                <Icon name="play" size={14} /><span>{running ? 'Running...' : 'Run command'}</span>
              </button>
              <span className="muted">Ctrl/Cmd + Enter to run</span>
            </div>
            <span className="muted">
              {selectedShell ? <><strong>{selectedShell.label}</strong>{selectedShell.resolvedPath ? <> · <code>{selectedShell.resolvedPath}</code></> : null}</> : 'Select a shell'}
            </span>
          </div>

          {env ? <p className="muted" style={{ margin: 0 }}>Mode: <code>{env.mode || 'full'}</code> · Default: <code>{env.defaultShell}</code> · Max output: {env.limits.maxOutputKb} KB · Max timeout: {env.limits.timeoutMs} ms{env.allowedCommandPrefixes?.length ? ` · Allowed prefixes: ${env.allowedCommandPrefixes.join(', ')}` : ''}</p> : null}

          <div style={{ display: 'grid', gap: 10 }}>
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Output</span>
              {result ? (
                <span className="muted">
                  {result.shell} · exit {String(result.exitCode)} · {result.durationMs} ms · {result.stdoutBytes}/{result.stderrBytes} bytes
                  {result.timedOut ? ' · timed out' : ''}
                  {result.truncated ? ' · truncated' : ''}
                </span>
              ) : <span className="muted">No command run yet</span>}
            </div>

            {result ? (
              <div className="kv-grid kv-list">
                <div className="kv"><span>Status</span><strong className={result.ok ? 'badge-good' : 'badge-bad'}>{result.ok ? 'ok' : 'failed'}</strong></div>
                <div className="kv"><span>Exit code</span><strong>{String(result.exitCode)}</strong></div>
                <div className="kv"><span>Signal</span><strong>{result.signal || '-'}</strong></div>
                <div className="kv"><span>Duration</span><strong>{result.durationMs} ms</strong></div>
              </div>
            ) : null}

            <div>
              <div className="section-title">stdout</div>
              <pre className="metrics-output" style={{ minHeight: 140 }}>{result?.stdout || (running ? 'Running...' : '(empty)')}</pre>
            </div>
            <div>
              <div className="section-title">stderr</div>
              <pre className="metrics-output" style={{ minHeight: 90 }}>{result?.stderr || '(empty)'}</pre>
            </div>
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
        <span>DukaanHub server shell · system-admin only, env-gated, audited</span>
        <span>Endpoints: <code>GET /api/v1/monitor/shell/env</code> · <code>POST /api/v1/monitor/shell/exec</code></span>
      </footer>
    </main>
  );
}
