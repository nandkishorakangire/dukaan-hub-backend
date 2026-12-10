'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '../components/ui';
import { API, setSession } from '../lib/monitor-auth';

export default function MonitorLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    try {
      const res = await fetch(`${API}/monitor/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Login failed (${res.status})`);
      setSession({ accessToken: body.accessToken, refreshToken: body.refreshToken, user: body.user });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally { setLoading(false); }
  }

  return (
    <main className="shell" style={{ maxWidth: 560, margin: '40px auto' }}>
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title"><span className="brand-mark" style={{ width: 36, height: 36 }}><Icon name="server" size={18} /></span> DukaanHub Monitor</div>
            <p className="panel-sub">Secure admin / system-admin sign in</p>
          </div>
        </div>
        <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
          <div className="banner banner-info"><Icon name="alert" size={16} /><span>Separate monitor database authentication. Access is restricted to authorized monitor users only.</span></div>
          <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <span className="muted">Email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@dukaanhub.local" required />
            </label>
            <label style={{ display: 'grid', gap: 6 }}>
              <span className="muted">Password</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" required />
            </label>
            {error ? <div className="banner banner-error"><Icon name="alert" size={16} /><span>{error}</span></div> : null}
            <button type="submit" disabled={loading || !email || !password}>{loading ? 'Signing in...' : 'Sign in'}</button>
          </form>
        </div>
      </div>
    </main>
  );
}
