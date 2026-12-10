'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { formatClock, Icon, Panel } from '../components/ui';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API = `${API_BASE}/api/v1`;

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
  const [token, setToken] = useState('');
  const [env, setEnv] = useState<ShellEnvResponse | null>(null);
  const [shell, setShell] = useState('');
  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(120000);
  const [result, setResult] = useState<ExecResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingEnv, setLoadingEnv] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('monitor_admin_token') : null;
    if (saved) setToken(saved);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (token) window.localStorage.setItem('monitor_admin_token', token);
      else window.localStorage.removeItem('monitor_admin_token');
    }
  }, [token]);

  const headers = useCallback(() => ({
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }), [token]);

  const loadEnv = useCallback(async () => {
    setLoadingEnv(true);
    setError(null);
    try {
      const res = await fetch(`${API}/monitor/shell/env`, { headers: headers(), cache: 'no-store' });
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
  }, [headers, shell, cwd]);

  async function run() {
    if (!command.trim()) { setError('Command is required.'); return; }
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`${API}/monitor/shell/exec`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ shell, command, cwd: cwd || undefined, timeoutMs }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Command failed (${res.status})`);
      setResult(body as ExecResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute command');
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="terminal" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Shell</span></h1>
            <p>Admin-only server shell access (env-gated, audited)</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${env?.enabled ? 'warn' : 'neutral'}`}>
            <span className="live-dot" />
            {env ? (env.enabled ? 'Shell enabled' : 'Shell disabled') : 'Not loaded'}
          </span>
          <div className="updated">
            <span>{env ? `${env.platform} ${env.arch}` : 'Load env to see available shells.'}</span>
          </div>
        </div>
      </header>

      <MonitorNav active="shell" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span><strong>Shell error:</strong> {error}</span>
        </div>
      ) : null}

      <div className="banner banner-warn">
        <Icon name="alert" size={18} />
        <span>
          <strong>High risk:</strong> commands run on the server with the app process privileges. This endpoint is admin-only and audited, and requires <code>MONITOR_SHELL_ENABLED=true</code>.
        </span>
      </div>

      <Panel title="Admin access" subtitle="Bearer token is stored locally in this browser for convenience">
        <div className="panel-body" style={{ display: 'grid', gap: 10 }}>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Admin bearer token" autoComplete="off" aria-label="Admin bearer token" />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="ghost-btn" onClick={() => void loadEnv()} disabled={loadingEnv || !token}>
              <Icon name="refresh" size={16} />
              <span>{loadingEnv ? 'Loading...' : 'Load shells/env'}</span>
            </button>
          </div>
          {env ? <p className="muted">Mode: <code>{env.mode || 'full'}</code> | Default shell: <code>{env.defaultShell}</code> | Max output: {env.limits.maxOutputKb} KB | Max timeout: {env.limits.timeoutMs} ms{env.allowedCommandPrefixes?.length ? ` | Allowed prefixes: ${env.allowedCommandPrefixes.join(', ')}` : ''}</p> : null}
        </div>
      </Panel>

      <Panel title="Run command" subtitle="Select a shell/CLI environment and execute a command">
        <div className="panel-body" style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <span className="muted">Shell / CLI</span>
              <select value={shell} onChange={(e) => setShell(e.target.value)} aria-label="Shell">
                <option value="">Select shell...</option>
                {(env?.shells ?? []).map((s) => (
                  <option key={s.id} value={s.id} disabled={!s.available}>
                    {s.label}{s.available ? '' : ' (not available)'}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6 }}>
              <span className="muted">Working directory</span>
              <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={env?.cwd || 'Server cwd'} aria-label="Working directory" />
            </label>
            <label style={{ display: 'grid', gap: 6 }}>
              <span className="muted">Timeout (ms)</span>
              <input type="number" min={1000} max={env?.limits.timeoutMs ?? 600000} value={timeoutMs} onChange={(e) => setTimeoutMs(Number(e.target.value) || 120000)} aria-label="Timeout ms" />
            </label>
          </div>

          <label style={{ display: 'grid', gap: 6 }}>
            <span className="muted">Command</span>
            <textarea value={command} onChange={(e) => setCommand(e.target.value)} rows={6} placeholder={shell === 'node' ? "console.log(process.version)" : shell === 'python' ? "print('hello')" : "echo hello"} aria-label="Command" style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }} />
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" onClick={() => void run()} disabled={running || !token || !shell || !command.trim()}>
              {running ? 'Running...' : 'Run command'}
            </button>
            <span className="muted">Use PowerShell/cmd/bash/sh/zsh/WSL/node/python as available on the server.</span>
          </div>
        </div>
      </Panel>

      {env ? (
        <Panel title="Available environments" subtitle="Detected on the server">
          <div className="panel-body check-list">
            {env.shells.map((s) => (
              <div className="check-row" key={s.id}>
                <span className={`status-badge ${s.available ? 'passed' : 'failed'}`}>{s.available ? 'available' : 'missing'}</span>
                <strong>{s.label}</strong>
                <span className="check-detail" title={s.resolvedPath || ''}>{s.resolvedPath || s.executable}</span>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      {result ? (
        <Panel title="Result" subtitle={`${result.shell} � exit ${result.exitCode ?? 'null'} � ${result.durationMs} ms`}>
          <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
            <div className="kv-list">
              <div className="kv"><span>Status</span><strong className={result.ok ? 'status-text passed' : 'status-text failed'}>{result.ok ? 'ok' : 'failed'}</strong></div>
              <div className="kv"><span>Exit code</span><strong>{String(result.exitCode)}</strong></div>
              <div className="kv"><span>Signal</span><strong>{result.signal || '-'}</strong></div>
              <div className="kv"><span>Timed out</span><strong>{String(result.timedOut)}</strong></div>
              <div className="kv"><span>Truncated</span><strong>{String(result.truncated)}</strong></div>
              <div className="kv"><span>stdout / stderr bytes</span><strong>{result.stdoutBytes} / {result.stderrBytes}</strong></div>
            </div>
            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>stdout</div>
              <pre className="metrics-output" style={{ minHeight: 120 }}>{result.stdout || '(empty)'}</pre>
            </div>
            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>stderr</div>
              <pre className="metrics-output" style={{ minHeight: 80 }}>{result.stderr || '(empty)'}</pre>
            </div>
          </div>
        </Panel>
      ) : null}

      <footer className="footer">
        <span>DukaanHub server shell � admin-only, env-gated, audited</span>
        <span>Endpoints: <code>GET /api/v1/monitor/shell/env</code> � <code>POST /api/v1/monitor/shell/exec</code></span>
      </footer>
    </main>
  );
}
