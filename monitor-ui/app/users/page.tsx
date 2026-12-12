'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatClock, Icon, Panel, StatCard } from '../components/ui';
import { clearSession, getStoredUser, monitorJson, type MonitorUser } from '../lib/monitor-auth';

type FormState = { email: string; name: string; password: string; role: 'admin' | 'system_admin' };

export default function MonitorUsersPage() {
  const [me, setMe] = useState<MonitorUser | null>(getStoredUser());
  const [users, setUsers] = useState<MonitorUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState<FormState>({ email: '', name: '', password: '', role: 'admin' });

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const my = await monitorJson<MonitorUser>('/monitor/auth/me');
      setMe(my);
      if (my.role === 'system_admin') {
        const list = await monitorJson<MonitorUser[]>('/monitor/auth/users');
        setUsers(list);
      } else {
        setUsers([]);
      }
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed to load user details'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault(); setError(null); setMessage(null);
    try {
      await monitorJson('/monitor/auth/users', { method: 'POST', body: JSON.stringify(form) });
      setMessage(`Created monitor user ${form.email}`);
      setForm({ email: '', name: '', password: '', role: 'admin' });
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed to create user'); }
  }

  async function toggleActive(user: MonitorUser) {
    setError(null); setMessage(null);
    try {
      await monitorJson(`/monitor/auth/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !user.is_active }) });
      setMessage(`${user.is_active ? 'Disabled' : 'Enabled'} ${user.email}`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed to update user'); }
  }

  async function changeRole(user: MonitorUser, role: 'admin' | 'system_admin') {
    setError(null); setMessage(null);
    try {
      await monitorJson(`/monitor/auth/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ role }) });
      setMessage(`Updated role for ${user.email}`);
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed to update role'); }
  }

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
            <h1>DukaanHub <span>Monitor Users</span></h1>
            <p>Authenticated monitor identity, roles and access control</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className={`live-pill tone-${me?.role === 'system_admin' ? 'good' : 'info'}`}><span className="live-dot" />{me?.role ?? 'unknown'}</span>
          <div className="updated">
            <span>{me ? `Signed in as ${me.email}` : 'Loading...'}</span>
            <button type="button" className="ghost-btn" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={16} /><span>{loading ? 'Loading' : 'Refresh'}</span></button>
            <button type="button" className="ghost-btn" onClick={() => void logout()}>Logout</button>
          </div>
        </div>
      </header>

      {error ? <div className="banner banner-error"><Icon name="alert" size={18} /><span><strong>Auth error:</strong> {error}</span></div> : null}
      {message ? <div className="banner banner-info"><Icon name="check" size={18} /><span>{message}</span></div> : null}

      <section className="stat-grid" aria-label="User summary">
        <StatCard label="Signed-in user" value={me?.name || '-'} sub={me?.email || 'No session'} tone="info" icon="server" />
        <StatCard label="Role" value={me?.role === 'system_admin' ? 'System Admin' : me?.role === 'admin' ? 'Admin' : '-'} sub="Monitor access role" tone={me?.role === 'system_admin' ? 'good' : 'info'} icon="check" />
        <StatCard label="Account status" value={me?.is_active ? 'Active' : me ? 'Inactive' : '-'} sub={me?.last_login_at ? `Last login ${formatClock(me.last_login_at)}` : 'No login recorded'} tone={me?.is_active ? 'good' : 'bad'} icon="pulse" />
        <StatCard label="Managed users" value={me?.role === 'system_admin' ? String(users.length) : 'Restricted'} sub={me?.role === 'system_admin' ? 'Visible to system admin' : 'System admin only'} tone="neutral" icon="requests" />
      </section>

      <div className="split">
        <Panel title="My monitor profile" subtitle="Details from separate monitor auth database">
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

        <Panel title="Access rules" subtitle="Strict monitor authentication policy">
          <div className="panel-body kv-list">
            <div className="kv"><span>Auth database</span><strong>Separate monitor DB (MONITOR_PRIMARY_DATABASE_URL / MONITOR_LOCAL_DATABASE_URL)</strong></div>
            <div className="kv"><span>Auth method</span><strong>Monitor JWT + refresh session</strong></div>
            <div className="kv"><span>Public monitor routes</span><strong>Login / refresh only</strong></div>
            <div className="kv"><span>Admin role</span><strong>Can view monitor after login</strong></div>
            <div className="kv"><span>System admin role</span><strong>User management + shell exec + config edits</strong></div>
            <div className="kv"><span>Session invalidation</span><strong>Logout / disable / password change revokes sessions</strong></div>
          </div>
        </Panel>
      </div>

      {me?.role === 'system_admin' ? (
        <>
          <Panel title="Create monitor user" subtitle="System admin only">
            <div className="panel-body">
              <form onSubmit={createUser} style={{ display: 'grid', gap: 12 }}>
                <div className="form-grid">
                  <label className="form-field"><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
                  <label className="form-field"><span>Email</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
                  <label className="form-field"><span>Password</span><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={8} required /></label>
                  <label className="form-field"><span>Role</span>
                    <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as FormState['role'] })}>
                      <option value="admin">admin</option>
                      <option value="system_admin">system_admin</option>
                    </select>
                  </label>
                </div>
                <div className="form-actions">
                  <button type="submit" className="btn-primary"><Icon name="check" size={14} /><span>Create user</span></button>
                </div>
              </form>
            </div>
          </Panel>

          <Panel title="Monitor users" subtitle="All users in separate monitor auth database">
            <div className="panel-body">
              {users.length ? (
                <div className="table-wrap" style={{ padding: 0 }}>
                  <table className="req-table">
                    <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Last login</th><th>Actions</th></tr></thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td>{u.name}</td>
                          <td className="muted">{u.email}</td>
                          <td><span className={`code ${u.role === 'system_admin' ? 'code-2xx' : 'code-3xx'}`}>{u.role}</span></td>
                          <td><span className={`status-badge ${u.is_active ? 'passed' : 'failed'}`}>{u.is_active ? 'active' : 'disabled'}</span></td>
                          <td className="muted">{u.last_login_at ? formatClock(u.last_login_at) : '-'}</td>
                          <td>
                            <div className="panel-action-row">
                              {me?.id !== u.id ? (
                                <button type="button" className="ghost-btn" onClick={() => void toggleActive(u)}>{u.is_active ? 'Disable' : 'Enable'}</button>
                              ) : null}
                              {me?.id !== u.id ? (
                                <button type="button" className="ghost-btn" onClick={() => void changeRole(u, u.role === 'system_admin' ? 'admin' : 'system_admin')}>Make {u.role === 'system_admin' ? 'admin' : 'system_admin'}</button>
                              ) : <span className="muted">Current account</span>}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="empty">No users loaded.</p>}
            </div>
          </Panel>
        </>
      ) : null}

      <footer className="footer">
        <span>DukaanHub monitor users · strict auth, separate monitor DB</span>
        <span>Endpoints: <code>/api/v1/monitor/auth/*</code></span>
      </footer>
    </main>
  );
}