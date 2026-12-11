'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatClock, Icon, Panel, StatCard } from '../components/ui';
import { clearSession, getStoredUser, monitorJson, type MonitorUser } from '../lib/monitor-auth';

export default function MonitorProfilePage() {
  const [me, setMe] = useState<MonitorUser | null>(getStoredUser());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const my = await monitorJson<MonitorUser>('/monitor/auth/me');
      setMe(my);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function logout() {
    try { await monitorJson('/monitor/auth/logout', { method: 'POST' }); } catch {}
    clearSession();
    window.location.href = '/monitor/login/';
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="server" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Profile</span></h1>
            <p>Signed-in monitor account details</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${me?.role === 'system_admin' ? 'good' : 'info'}`}>
            <span className="live-dot" />{me?.role ?? 'unknown'}
          </span>
          <button type="button" className="refresh-btn" onClick={() => void load()} disabled={loading}>
            <Icon name="refresh" size={16} /><span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
          <button type="button" className="ghost-btn" onClick={() => void logout()}>Logout</button>
        </div>
      </header>

      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Profile error:</strong> {error}</span></div> : null}

      <section className="stat-grid" aria-label="Profile summary">
        <StatCard label="Signed-in user" value={me?.name || '-'} sub={me?.email || 'No session'} tone="info" icon="server" />
        <StatCard label="Role" value={me?.role === 'system_admin' ? 'System Admin' : me?.role === 'admin' ? 'Admin' : '-'} sub="Monitor access role" tone={me?.role === 'system_admin' ? 'good' : 'info'} icon="check" />
        <StatCard label="Account status" value={me?.is_active ? 'Active' : me ? 'Inactive' : '-'} sub={me?.last_login_at ? `Last login ${formatClock(me.last_login_at)}` : 'No login recorded'} tone={me?.is_active ? 'good' : 'bad'} icon="pulse" />
      </section>

      <div className="split">
        <Panel title="Account details" subtitle="Monitor auth profile (separate monitor DB)">
          <div className="panel-body kv-list">
            <div className="kv"><span>Name</span><strong>{me?.name || '-'}</strong></div>
            <div className="kv"><span>Email</span><strong>{me?.email || '-'}</strong></div>
            <div className="kv"><span>Role</span><strong>{me?.role || '-'}</strong></div>
            <div className="kv"><span>User ID</span><strong className="mono">{me?.id || '-'}</strong></div>
            <div className="kv"><span>Active</span><strong>{me ? String(me.is_active) : '-'}</strong></div>
            <div className="kv"><span>Last login</span><strong>{me?.last_login_at ? formatClock(me.last_login_at) : '-'}</strong></div>
            <div className="kv"><span>Created</span><strong>{me?.created_at ? formatClock(me.created_at) : '-'}</strong></div>
            <div className="kv"><span>Updated</span><strong>{me?.updated_at ? formatClock(me.updated_at) : '-'}</strong></div>
          </div>
        </Panel>

        <Panel title="Access" subtitle="What this account can do">
          <div className="panel-body kv-list">
            <div className="kv"><span>Authentication</span><strong>Monitor JWT + refresh session</strong></div>
            <div className="kv"><span>Admin role</span><strong>Can view monitor after login</strong></div>
            <div className="kv"><span>System admin role</span><strong>User management + shell exec + config edits</strong></div>
            <div className="kv"><span>Session control</span><strong>Logout revokes current session</strong></div>
          </div>
        </Panel>
      </div>
    </main>
  );
}
