'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { formatClock, Icon, Panel } from '../components/ui';
import EditableConfigEditor from './EditableConfigEditor';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API = `${API_BASE}/api/v1`;

interface SettingItem {
  key: string;
  value: string;
  note?: string;
}

interface SettingsGroup {
  title: string;
  description: string;
  items: SettingItem[];
}

interface SettingsResponse {
  generatedAt: string;
  groups: SettingsGroup[];
}

export default function ServerSettingsPage() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await monitorFetch(`/monitor/settings`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Settings endpoint returned ${response.status}`);
      setData((await response.json()) as SettingsResponse);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load server settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    if (!data) return [];
    const needle = search.trim().toLowerCase();
    if (!needle) return data.groups;
    return data.groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${item.key} ${item.value} ${item.note ?? ''}`.toLowerCase().includes(needle),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [data, search]);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="server" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Server Settings</span>
            </h1>
            <p>Read-only configuration and feature flags</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="chip">
            <Icon name="clock" size={14} />{' '}
            {data ? `Read ${formatClock(data.generatedAt)}` : 'Loading…'}
          </span>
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
      </header>

      <MonitorNav active="settings" />

      <EditableConfigEditor api={API} />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Request issue:</strong> {error}
          </span>
        </div>
      ) : null}

      <div className="banner banner-info">
        <Icon name="server" size={18} />
        <span>
          Settings come from environment variables and are <strong>read-only</strong>. Secrets are
          reduced to “Configured” / “Not configured”.
        </span>
      </div>

      <div className="metrics-toolbar">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Filter settings (e.g. CORS, OTP, Razorpay)"
          aria-label="Filter settings"
        />
        <span className="chip">
          {groups.reduce((total, group) => total + group.items.length, 0)} values
        </span>
      </div>

      <div className="settings-grid">
        {groups.map((group) => (
          <Panel key={group.title} title={group.title} subtitle={group.description}>
            <div className="panel-body kv-list">
              {group.items.map((item) => (
                <div className="kv" key={item.key}>
                  <span title={item.note}>{item.key}</span>
                  <strong
                    className={
                      item.value === 'Configured' || item.value === 'Not configured'
                        ? `status-text ${item.value === 'Configured' ? 'passed' : 'failed'}`
                        : undefined
                    }
                  >
                    {item.value}
                  </strong>
                </div>
              ))}
            </div>
          </Panel>
        ))}
      </div>

      {data && groups.length === 0 ? (
        <div className="card">
          <div className="panel-body">
            <p className="empty" style={{ margin: 0 }}>No settings match &quot;{search}&quot;.</p>
          </div>
        </div>
      ) : null}
      {!data && !error ? <div className="skeleton" /> : null}

      <footer className="footer">
        <span>DukaanHub server settings · no secret values are ever returned</span>
        <span>
          Endpoint: <code>GET /api/v1/monitor/settings</code>
        </span>
      </footer>
    </main>
  );
}
