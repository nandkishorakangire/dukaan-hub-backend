'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useRef, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { Icon, Panel } from '../components/ui';
import { monitorFetch, getAccessToken } from '../lib/monitor-auth';

interface ShellInfo { id: string; label: string; executable: string; available: boolean; resolvedPath: string | null; }
interface ShellEnvResponse { enabled: boolean; cwd: string; defaultShell: string; shells: ShellInfo[]; }
type Tab = { tabId: string; sessionId: string | null; shell: string; cwd: string; label: string; status: string };

const TABS_KEY = 'monitor_shell_pty_tabs';
const ACTIVE_TAB_KEY = 'monitor_shell_pty_active_tab';

function uid() { return Math.random().toString(36).slice(2, 10); }

export default function ShellPage() {
  const socketRef = useRef<any>(null);
  const termsRef = useRef<Record<string, { term: any; fit: any; host: HTMLDivElement | null; opened: boolean; pending: string[]; creating?: boolean }>>({});
  const hostsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const tabsRef = useRef<Tab[]>([]);
  const activeTabIdRef = useRef<string>('');
  const startTabRef = useRef<(id: string) => Promise<void>>(async () => {});
  // no terminal marker injection (causes cursor/placement issues)

  const [env, setEnv] = useState<ShellEnvResponse | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTabId, setActiveTabId] = useState('');
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [globalStatus, setGlobalStatus] = useState('disconnected');

  const persistTabs = (next: Tab[], activeId?: string) => {
    try { localStorage.setItem(TABS_KEY, JSON.stringify(next.map(({ tabId, sessionId, shell, cwd, label, status }) => ({ tabId, sessionId, shell, cwd, label, status })))); } catch {}
    if (activeId) try { localStorage.setItem(ACTIVE_TAB_KEY, activeId); } catch {}
  };

  const updateTabs = (updater: (prev: Tab[]) => Tab[]) => {
    setTabs((prev) => {
      const next = updater(prev);
      tabsRef.current = next;
      persistTabs(next, activeTabIdRef.current);
      return next;
    });
  };

  const setActive = (id: string) => {
    activeTabIdRef.current = id;
    setActiveTabId(id);
    try { localStorage.setItem(ACTIVE_TAB_KEY, id); } catch {}
    // fit active terminal after it becomes visible
    setTimeout(() => {
      const t = termsRef.current[id];
      if (t?.fit && t?.term && t?.opened) {
        try { t.fit.fit(); } catch {}
        try { t.term.focus(); } catch {}
        const tab = tabsRef.current.find((x) => x.tabId === id);
        if (tab?.sessionId && socketRef.current?.connected) {
          socketRef.current.emit('shell:resize', { sessionId: tab.sessionId, cols: t.term.cols, rows: t.term.rows });
        }
      }
    }, 50);
  };

  const loadEnv = useCallback(async () => {
    try {
      const res = await monitorFetch('/monitor/shell/env');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Failed to load shell env (${res.status})`);
      const data = body as ShellEnvResponse;
      setEnv(data);
      const available = new Set((data.shells || []).filter((s) => s.available).map((s) => s.id));
      const fallback = data.defaultShell || (data.shells || []).find((s) => s.available)?.id || 'bash';
      // normalize tab shells to available shells
      updateTabs((prev) => prev.map((t) => ({
        ...t,
        shell: (t.shell && available.has(t.shell)) ? t.shell : fallback,
        cwd: t.cwd || data.cwd || '',
      })));
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load shell environment'); }
  }, []);

  useEffect(() => { void loadEnv(); }, [loadEnv]);

  useEffect(() => {
    if (!connected) return;
    const pending = tabs.find((t) => t.status === 'pendingStart');
    if (!pending) return;
    let cancelled = false;
    const tryStart = async () => {
      if (cancelled) return;
      const entry = termsRef.current[pending.tabId];
      if (!entry?.term) {
        const host = hostsRef.current[pending.tabId];
        if (host) await ensureTerminal(pending.tabId, host);
      }
      const ready = termsRef.current[pending.tabId]?.term;
      if (!ready) { setTimeout(() => { void tryStart(); }, 150); return; }
      await startTabRef.current(pending.tabId);
    };
    const timer = setTimeout(() => { void tryStart(); }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tabs, connected]);

  // restore tabs
  useEffect(() => {
    let initial: Tab[] = [];
    try {
      const raw = localStorage.getItem(TABS_KEY);
      if (raw) initial = JSON.parse(raw);
    } catch {}
    if (!initial.length) {
      initial = [{ tabId: uid(), sessionId: null, shell: 'bash', cwd: '', label: 'Terminal 1', status: 'idle' }];
    }
    initial = initial.map((t, i) => ({ ...t, status: t.sessionId ? 'restoring' : 'idle', label: t.label || `Terminal ${i + 1}` }));
    tabsRef.current = initial;
    setTabs(initial);
    const savedActive = (() => { try { return localStorage.getItem(ACTIVE_TAB_KEY) || ''; } catch { return ''; } })();
    const active = initial.find((t) => t.tabId === savedActive)?.tabId || initial[0].tabId;
    activeTabIdRef.current = active;
    setActiveTabId(active);
  }, []);

  // init socket once
  useEffect(() => {
    let disposed = false;
    (async () => {
      const [{ io }] = await Promise.all([import('socket.io-client')]);
      if (disposed) return;
      const token = getAccessToken();
      const ns = io(`${window.location.origin}/monitor-shell`, {
        path: '/realtime/v1/socket.io',
        transports: ['websocket', 'polling'],
        auth: { token },
      });
      socketRef.current = ns;

      ns.on('connect', () => {
        setConnected(true); setGlobalStatus('connected'); setError(null);
        // attach existing sessions
        for (const tab of tabsRef.current) {
          if (tab.sessionId) ns.emit('shell:attach', { sessionId: tab.sessionId });
        }
      });
      ns.on('disconnect', () => { setConnected(false); setGlobalStatus('disconnected'); });
      ns.on('shell:ready', () => {
        setGlobalStatus('ready');
        for (const tab of tabsRef.current) {
          if (tab.sessionId && ns.connected) ns.emit('shell:attach', { sessionId: tab.sessionId });
        }
      });
      ns.on('shell:started', (p: any) => {
        const tab = tabsRef.current.find((t) => t.sessionId === p.sessionId) || tabsRef.current.find((t) => !t.sessionId && t.status === 'starting');
        if (!tab) return;
        updateTabs((prev) => prev.map((t) => t.tabId === tab.tabId ? { ...t, sessionId: p.sessionId, status: 'active', shell: p.shell || t.shell, cwd: p.cwd || t.cwd } : t));
        const entry = termsRef.current[tab.tabId];
        if (entry?.term) {
          entry.term.options.disableStdin = false;
          entry.term.options.cursorBlink = true;
          entry.term.options.theme = { ...(entry.term.options.theme || {}), background: '#0b1020', cursor: '#cbd5e1' };
          if (activeTabIdRef.current === tab.tabId) { try { entry.term.focus(); } catch {} }
        }
      });
      ns.on('shell:data', (p: any) => {
        const tab = tabsRef.current.find((t) => t.sessionId === p.sessionId);
        if (!tab) return;
        const entry = termsRef.current[tab.tabId];
        if (p?.data) {
          const data = p.data as string;
          if (entry?.term && entry.opened) entry.term.write(data);
          else {
            if (!entry) termsRef.current[tab.tabId] = { term: null, fit: null, host: null, opened: false, pending: [data] };
            else entry.pending.push(data);
          }
        }
      });
      ns.on('shell:exit', (p: any) => {
        const tab = tabsRef.current.find((t) => t.sessionId === p.sessionId);
        if (!tab) return;
        const entry = termsRef.current[tab.tabId];
        if (entry?.term) {
          entry.term.writeln(`\r\n[session exited code=${p?.exitCode} signal=${p?.signal ?? ''}]`);
          entry.term.options.disableStdin = true;
          entry.term.options.cursorBlink = false;
          entry.term.options.theme = { ...(entry.term.options.theme || {}), background: '#0b1020', cursor: '#0b1020' };
        }
        updateTabs((prev) => prev.map((t) => t.tabId === tab.tabId ? { ...t, status: 'exited', sessionId: null } : t));
      });
      ns.on('shell:error', (p: any) => {
        const msg = p?.message || 'Shell error';
        setError(msg);
        if (msg.toLowerCase().includes('session not found')) {
          const sid = p?.sessionId;
          const affected = tabsRef.current.filter((t) => (sid && t.sessionId === sid) || (!sid && t.status === 'restoring'));
          for (const tab of affected) {
            const entry = termsRef.current[tab.tabId];
            if (entry?.term) {
              entry.term.writeln('\r\n[previous session is no longer running on the server. Click Start / Restart]');
              entry.term.options.disableStdin = true;
              entry.term.options.cursorBlink = false;
              entry.term.options.theme = { ...(entry.term.options.theme || {}), background: '#0b1020', cursor: '#0b1020' };
            }
          }
          updateTabs((prev) => prev.map((t) => (sid && t.sessionId === sid) || (!sid && t.status === 'restoring') ? { ...t, sessionId: null, status: 'idle' } : t));
        }
      });
      ns.on('connect_error', (e: any) => { setError(e?.message || 'Socket connection error'); setGlobalStatus('error'); });
    })();

    return () => {
      disposed = true;
      try { socketRef.current?.disconnect(); } catch {}
      socketRef.current = null;
      for (const k of Object.keys(termsRef.current)) {
        try { termsRef.current[k].term?.dispose?.(); } catch {}
      }
      termsRef.current = {};
    };
  }, []);

  // create terminals for tabs when hosts mount
  const ensureTerminal = async (tabId: string, host: HTMLDivElement | null) => {
    hostsRef.current[tabId] = host;
    if (!host) return;
    const existing = termsRef.current[tabId];
    if (existing?.opened && existing.host === host) return;
    if (existing?.opened || existing?.creating) return;
    termsRef.current[tabId] = { term: existing?.term ?? null, fit: existing?.fit ?? null, host, opened: false, pending: existing?.pending || [], creating: true };
    const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
    // @ts-expect-error - xterm css side-effect import
    await import('@xterm/xterm/css/xterm.css');
    if (!hostsRef.current[tabId]) return;
    const term = new Terminal({ cursorBlink: false, cursorInactiveStyle: 'none', disableStdin: true, convertEol: true, fontSize: 13, theme: { background: '#0b1020', cursor: '#0b1020' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostsRef.current[tabId]!);
    try { fit.fit(); } catch {}
    term.onData((data: string) => {
      const tab = tabsRef.current.find((t) => t.tabId === tabId);
      if (tab?.sessionId && socketRef.current) socketRef.current.emit('shell:input', { sessionId: tab.sessionId, data });
    });
    const pending = termsRef.current[tabId]?.pending || [];
    termsRef.current[tabId] = { term, fit, host: hostsRef.current[tabId]!, opened: true, pending: [], creating: false };
    const tab = tabsRef.current.find((t) => t.tabId === tabId);
    if (tab?.status === 'active' && tab.sessionId) {
      term.options.disableStdin = false;
      term.options.cursorBlink = true;
      term.options.theme = { ...(term.options.theme || {}), background: '#0b1020', cursor: '#cbd5e1' };
    }
    if (pending.length) {
      try { term.write(pending.join('')); } catch {}
    }
    if (activeTabIdRef.current === tabId) {
      setTimeout(() => { try { fit.fit(); term.focus(); } catch {} }, 50);
    }
  };

  // refit on window resize for active tab
  useEffect(() => {
    const onResize = () => {
      const id = activeTabIdRef.current;
      const entry = termsRef.current[id];
      const tab = tabsRef.current.find((t) => t.tabId === id);
      if (entry?.fit && entry?.term) {
        try { entry.fit.fit(); } catch {}
        if (tab?.sessionId && socketRef.current?.connected) {
          socketRef.current.emit('shell:resize', { sessionId: tab.sessionId, cols: entry.term.cols, rows: entry.term.rows });
        }
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function addTab() {
    const n = tabsRef.current.length + 1;
    const active = tabsRef.current.find((t) => t.tabId === activeTabIdRef.current);
    const selectedShell = active?.shell || env?.defaultShell || 'bash';
    const selectedCwd = active?.cwd || env?.cwd || '';
    const tab: Tab = { tabId: uid(), sessionId: null, shell: selectedShell, cwd: selectedCwd, label: `${selectedShell} ${n}`, status: 'pendingStart' };
    updateTabs((prev) => [...prev, tab]);
    setActive(tab.tabId);
  }

  function closeTab(tabId: string) {
    const tab = tabsRef.current.find((t) => t.tabId === tabId);
    if (tab?.sessionId && socketRef.current) socketRef.current.emit('shell:stop', { sessionId: tab.sessionId });
    try { termsRef.current[tabId]?.term?.dispose?.(); } catch {}
    delete termsRef.current[tabId];
    const remaining = tabsRef.current.filter((t) => t.tabId !== tabId);
    if (!remaining.length) {
      const fresh: Tab = { tabId: uid(), sessionId: null, shell: env?.defaultShell || 'bash', cwd: env?.cwd || '', label: 'Terminal 1', status: 'idle' };
      tabsRef.current = [fresh];
      setTabs([fresh]);
      persistTabs([fresh], fresh.tabId);
      setActive(fresh.tabId);
      return;
    }
    tabsRef.current = remaining;
    setTabs(remaining);
    persistTabs(remaining, activeTabIdRef.current);
    if (activeTabIdRef.current === tabId) setActive(remaining[remaining.length - 1].tabId);
  }

  async function startTab(tabId: string) {
    setError(null);
    const ns = socketRef.current;
    const tab = tabsRef.current.find((t) => t.tabId === tabId);
    if (!ns || !tab) return;
    let entry = termsRef.current[tab.tabId];
    if (!entry?.term) {
      const host = hostsRef.current[tab.tabId] || null;
      if (host) await ensureTerminal(tab.tabId, host);
      entry = termsRef.current[tab.tabId];
    }
    if (!entry?.term) {
      // terminal may not be mounted yet; keep pendingStart to retry
      if (tab.status === 'pendingStart') return;
      setError('Terminal not ready (initializing). Try again.');
      return;
    }
    try { entry.fit?.fit(); } catch {}
    if (tab.sessionId) {
      ns.emit('shell:stop', { sessionId: tab.sessionId });
    }
    updateTabs((prev) => prev.map((t) => t.tabId === tab.tabId ? { ...t, sessionId: null, status: 'starting' } : t));
    try { entry.term.clear(); } catch {}
    ns.emit('shell:start', { shell: tab.shell, cwd: tab.cwd || undefined, cols: entry.term.cols, rows: entry.term.rows });
  }

  startTabRef.current = startTab;

  async function startActive() {
    const tab = tabsRef.current.find((t) => t.tabId === activeTabIdRef.current);
    if (!tab) return;
    await startTab(tab.tabId);
  }

  function stopActive() {
    const tab = tabsRef.current.find((t) => t.tabId === activeTabIdRef.current);
    if (tab?.sessionId && socketRef.current) socketRef.current.emit('shell:stop', { sessionId: tab.sessionId });
  }

  function sendCtrlD() {
    const tab = tabsRef.current.find((t) => t.tabId === activeTabIdRef.current);
    if (tab?.sessionId && socketRef.current) socketRef.current.emit('shell:input', { sessionId: tab.sessionId, data: '\x04' });
  }

  async function copyOutput() {
    const tab = tabsRef.current.find((t) => t.tabId === activeTabIdRef.current);
    if (!tab) return;
    const entry = termsRef.current[tab.tabId];
    const term = entry?.term;
    if (!term) { setError('Terminal not ready'); return; }
    try {
      const buf = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      const text = lines.join('\n').replace(/\s+$/, '');
      await navigator.clipboard.writeText(text);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to copy terminal output');
    }
  }

  function updateActive(patch: Partial<Tab>) {
    const id = activeTabIdRef.current;
    updateTabs((prev) => prev.map((t) => t.tabId === id ? { ...t, ...patch } : t));
  }

  const active = tabs.find((t) => t.tabId === activeTabId) || tabs[0] || null;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="terminal" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Shell</span></h1>
            <p>Interactive PTY terminal (WebSocket + xterm.js) with multiple sessions</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${connected ? 'good' : 'neutral'}`}>
            <span className="live-dot" />
            {globalStatus}
          </span>
          <button type="button" className="refresh-btn" onClick={() => void loadEnv()}>
            <Icon name="refresh" size={16} /><span>Refresh env</span>
          </button>
        </div>
      </header>

      <MonitorNav active="shell" />
      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Shell error:</strong> {error}</span></div> : null}

      <Panel title="Interactive Terminal" subtitle="Real PTY sessions over WebSocket. Reload can reattach to live sessions."
        action={<span className={`status-badge ${connected ? 'passed' : 'failed'}`}>{connected ? 'socket connected' : 'socket disconnected'}</span>}>
        <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
          {active ? (
            <div className="form-grid">
              <label className="form-field">
                <span>Shell / CLI</span>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select value={active.shell} onChange={(e) => updateActive({ shell: e.target.value })} aria-label="Shell" style={{ flex: 1 }}>
                    {(env?.shells ?? []).filter((s) => s.available).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    {active.shell && !(env?.shells ?? []).some((s) => s.available && s.id === active.shell) ? <option value={active.shell}>{active.shell}</option> : null}
                    {!env?.shells?.some((s) => s.available) && !active.shell ? <option value="bash">bash</option> : null}
                  </select>
                  <button type="button" className="btn-secondary" onClick={addTab} style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>+ New tab</button>
                </div>
              </label>
              <label className="form-field">
                <span>Working directory</span>
                <input value={active.cwd} onChange={(e) => updateActive({ cwd: e.target.value })} placeholder={env?.cwd || 'Server cwd'} />
              </label>
              <div className="form-field">
                <span>Session</span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-primary" onClick={startActive} disabled={!connected}><Icon name="play" size={14} /><span>Start / Restart</span></button>
                  <button type="button" className="btn-secondary" onClick={sendCtrlD} disabled={!connected || !active?.sessionId}><span>Send Ctrl+D</span></button>
                  <button type="button" className="btn-secondary" onClick={stopActive} disabled={!connected}><span>Stop</span></button>
                </div>
              </div>
            </div>
          ) : null}

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', overflowX: 'auto', paddingBottom: 4 }}>
            {tabs.map((tab) => (
              <div key={tab.tabId} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 10, border: tab.tabId === activeTabId ? '1px solid rgba(255,255,255,0.28)' : '1px solid rgba(255,255,255,0.1)', background: tab.tabId === activeTabId ? 'rgba(255,255,255,0.08)' : 'transparent', cursor: 'pointer', whiteSpace: 'nowrap' }}
                onClick={() => setActive(tab.tabId)}>
                <span style={{ fontSize: 13 }}>{tab.label}</span>
                <span className="muted" style={{ fontSize: 11 }}>{tab.status}</span>
                <button type="button" onClick={(e) => { e.stopPropagation(); closeTab(tab.tabId); }}
                  style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 2px', fontSize: 14, lineHeight: 1 }} aria-label={`Close ${tab.label}`}>×</button>
              </div>
            ))}
          </div>
          {active ? <p className="muted" style={{ margin: 0, fontSize: 12 }}>Active tab: <code>{active.label}</code> · status: <code>{active.status}</code>{active.sessionId ? <> · session: <code>{active.sessionId}</code></> : null}</p> : null}

          <div style={{ position: 'relative', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 12, overflow: 'hidden', minHeight: 420, background: '#0b1020', padding: 12 }}>
            <button type="button" onClick={() => void copyOutput()} disabled={!active}
              title="Copy terminal output" aria-label="Copy terminal output"
              style={{ position: 'absolute', top: 10, right: 10, zIndex: 5, padding: 0, margin: 0, border: 'none', background: 'transparent', color: 'inherit', opacity: 0.85, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            </button>
            {tabs.map((tab) => (
              <div key={tab.tabId} style={{ display: tab.tabId === activeTabId ? 'block' : 'none', height: 480, width: '100%' }}
                ref={(el) => { void ensureTerminal(tab.tabId, el); }} />
            ))}
          </div>
          <p className="muted" style={{ margin: 0 }}>Tip: each tab is a separate PTY session. Switching tabs keeps session state. Reload auto-attaches live sessions.</p>
        </div>
      </Panel>
    </main>
  );
}
