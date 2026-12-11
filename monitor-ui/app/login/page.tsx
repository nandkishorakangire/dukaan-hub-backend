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
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API}/monitor/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Login failed (${res.status})`);
      setSession({ accessToken: body.accessToken, refreshToken: body.refreshToken, user: body.user });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <div className="login-wrap">
        <div className="login-brand">
          <span className="brand-mark login-brand-mark"><Icon name="server" size={22} /></span>
          <div>
            <h1>DukaanHub <span>Monitor</span></h1>
            <p>Secure access for authorized monitor users</p>
          </div>
        </div>

        <section className="card panel login-card">
          <header className="panel-head">
            <div>
              <h2>Sign in</h2>
              <p>Use your monitor admin or system-admin account.</p>
            </div>
          </header>

          <div className="panel-body">
            <div className="banner banner-info">
              <Icon name="alert" size={16} />
              <span>Monitor uses a separate authentication database. Only authorized users can continue.</span>
            </div>

            {error ? (
              <div className="banner banner-error" style={{ marginTop: 12, marginBottom: 0 }}>
                <Icon name="alert" size={16} />
                <span>{error}</span>
              </div>
            ) : null}

            <form onSubmit={submit} className="login-form">
              <label className="form-field">
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@dukaanhub.local"
                  autoComplete="username"
                  required
                />
              </label>

              <label className="form-field">
                <span>Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
              </label>

              <button type="submit" className="btn-primary login-submit" disabled={loading || !email || !password}>
                <Icon name="check" size={15} />
                <span>{loading ? 'Signing in...' : 'Sign in'}</span>
              </button>
            </form>
          </div>
        </section>

        <p className="login-foot muted">Protected monitor area · Separate auth DB · Session-based access</p>
      </div>
    </main>
  );
}
