'use client';

import { useCallback, useEffect, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch, getStoredUser } from '../lib/monitor-auth';
import { formatNumber, Icon, Panel, StatCard } from '../components/ui';

interface CustomPolicy {
  id: string;
  name: string;
  enabled: boolean;
  action_pattern: string;
  effect: 'deny' | 'limit';
  scope_type: 'global' | 'user' | 'role' | 'marketplace' | 'product' | 'service';
  scope_ids: string[];
  max_amount?: number;
  min_amount?: number;
}

export default function PoliciesPage() {
  const [policies, setPolicies] = useState<CustomPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [actionPattern, setActionPattern] = useState('order.*');
  const [effect, setEffect] = useState<'deny' | 'limit'>('deny');
  const [scopeType, setScopeType] = useState<CustomPolicy['scope_type']>('global');
  const [scopeIds, setScopeIds] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [minAmount, setMinAmount] = useState('');

  const isSystemAdmin = getStoredUser()?.role === 'system_admin';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await monitorFetch('/monitor/policies');
      if (!res.ok) throw new Error(`Policies endpoint returned ${res.status}`);
      const body = await res.json();
      setPolicies(body.policies ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load policies');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setError(null);
    const ids = scopeIds.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await monitorFetch('/monitor/policies', {
      method: 'POST',
      body: JSON.stringify({
        name,
        action_pattern: actionPattern,
        effect,
        scope_type: scopeType,
        scope_ids: ids,
        max_amount: maxAmount ? Number(maxAmount) : undefined,
        min_amount: minAmount ? Number(minAmount) : undefined,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(`Could not create policy (status ${res.status}): ${body?.message || 'system_admin required'}`);
      return;
    }
    setName('');
    setScopeIds('');
    setMaxAmount('');
    setMinAmount('');
    await load();
  };

  const toggle = async (policy: CustomPolicy) => {
    setBusyId(policy.id);
    const res = await monitorFetch(`/monitor/policies/${policy.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !policy.enabled }),
    });
    setBusyId(null);
    if (!res.ok) {
      setError(`Could not update policy (status ${res.status}). Requires system_admin.`);
      return;
    }
    await load();
  };

  const remove = async (policy: CustomPolicy) => {
    if (!window.confirm(`Delete policy "${policy.name}"?`)) return;
    setBusyId(policy.id);
    const res = await monitorFetch(`/monitor/policies/${policy.id}`, { method: 'DELETE' });
    setBusyId(null);
    if (!res.ok) {
      setError(`Could not delete policy (status ${res.status}). Requires system_admin.`);
      return;
    }
    await load();
  };

  const enabledCount = policies.filter((p) => p.enabled).length;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="settings" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>Policies</span>
            </h1>
            <p>Customised access policies per user, role, marketplace, product or service</p>
          </div>
        </div>
        <div className="topbar-right">
          <button type="button" onClick={() => void load()} disabled={loading} className="refresh-btn">
            <Icon name="refresh" size={16} />
            <span>{loading ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      <MonitorNav active="policies" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span><strong>Policies issue:</strong> {error}</span>
        </div>
      ) : null}

      {!isSystemAdmin ? (
        <div className="banner banner-warn">
          <Icon name="alert" size={18} />
          <span>You are signed in without the <strong>system_admin</strong> monitor role — policies are view-only here. Create/toggle/delete requires system_admin.</span>
        </div>
      ) : null}

      <section className="stat-grid" aria-label="Policy summary">
        <StatCard label="Policies" value={formatNumber(policies.length)} sub="Configured" tone="info" icon="settings" />
        <StatCard label="Enabled" value={formatNumber(enabledCount)} sub="Currently enforced" tone={enabledCount ? 'good' : 'neutral'} icon="check" />
        <StatCard label="Disabled" value={formatNumber(policies.length - enabledCount)} sub="Not enforced" tone="neutral" icon="x" />
      </section>

      <Panel title="Create policy" subtitle="Deny an action for a scope, or limit its amount. Examples: order.*, payment.create, auth.login, *">
        <div className="panel-body">
          <div className="metrics-toolbar">
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Policy name" aria-label="Policy name" />
            <input type="text" value={actionPattern} onChange={(e) => setActionPattern(e.target.value)} placeholder="Action pattern (order.*, payment.create)" aria-label="Action pattern" />
            <select value={effect} onChange={(e) => setEffect(e.target.value as 'deny' | 'limit')} aria-label="Effect" style={{ padding: '9px 12px', borderRadius: 9, border: '1px solid var(--border)', background: '#0b111d', color: 'var(--text)' }}>
              <option value="deny">Deny</option>
              <option value="limit">Amount limit</option>
            </select>
            <select value={scopeType} onChange={(e) => setScopeType(e.target.value as CustomPolicy['scope_type'])} aria-label="Scope type" style={{ padding: '9px 12px', borderRadius: 9, border: '1px solid var(--border)', background: '#0b111d', color: 'var(--text)' }}>
              <option value="global">Global (everyone)</option>
              <option value="user">Specific user(s)</option>
              <option value="role">Role(s)</option>
              <option value="marketplace">Marketplace(s)</option>
              <option value="product">Product(s)</option>
              <option value="service">Service(s)</option>
            </select>
            <input type="text" value={scopeIds} onChange={(e) => setScopeIds(e.target.value)} placeholder="Scope IDs, comma-separated (roles: buyer, seller…)" aria-label="Scope IDs" />
            <input type="number" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} placeholder="Max amount (limit)" aria-label="Max amount" />
            <input type="number" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} placeholder="Min amount (limit)" aria-label="Min amount" />
            <button type="button" className="run-btn" onClick={() => void create()} disabled={loading || !name.trim()}>
              <Icon name="play" size={14} /> Create policy
            </button>
          </div>
          <p className="empty" style={{ margin: 0 }}>
            Matching is by derived API action (method + route). Deny wins; amount limits apply when the request carries an amount field.
          </p>
        </div>
      </Panel>

      <Panel title="Configured policies" subtitle="Enforced by the API on every request — every policy change is audit-logged">
        <div className="panel-body table-wrap" style={{ padding: 0 }}>
          {policies.length ? (
            <table className="req-table">
              <thead><tr><th>Name</th><th>Action</th><th>Effect</th><th>Scope</th><th>Limits</th><th>State</th><th>Control</th></tr></thead>
              <tbody>
                {policies.map((p) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td className="mono">{p.action_pattern}</td>
                    <td><span className={`status-badge ${p.effect === 'deny' ? 'failed' : 'skipped'}`}>{p.effect}</span></td>
                    <td className="path" title={p.scope_ids.join(', ')}>{p.scope_type}{p.scope_ids.length ? `: ${p.scope_ids.join(', ')}` : ''}</td>
                    <td className="muted">{p.max_amount !== undefined || p.min_amount !== undefined ? `${p.min_amount ?? '—'} … ${p.max_amount ?? '—'}` : '—'}</td>
                    <td><span className={`status-badge ${p.enabled ? 'passed' : 'skipped'}`}>{p.enabled ? 'enabled' : 'disabled'}</span></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="ghost-btn" style={{ padding: '4px 10px' }} disabled={busyId === p.id} onClick={() => void toggle(p)}>
                          {p.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button type="button" className="ghost-btn" style={{ padding: '4px 10px' }} disabled={busyId === p.id} onClick={() => void remove(p)}>
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="empty" style={{ margin: 0, padding: '16px 18px' }}>{loading ? 'Loading policies…' : 'No custom policies yet — the API is unconstrained beyond roles, scopes and throttling.'}</p>
          )}
        </div>
      </Panel>

      <footer className="footer">
        <span>DukaanHub custom policies · deny/limit per user, role, marketplace, product or service</span>
        <span>API: <code>/api/v1/monitor/policies</code></span>
      </footer>
    </main>
  );
}
