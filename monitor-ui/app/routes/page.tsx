'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import MonitorNav from '../components/MonitorNav';
import { monitorFetch } from '../lib/monitor-auth';
import { Icon, Panel } from '../components/ui';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API = `${API_BASE}/api/v1`;

interface ApiRoute {
  method: string;
  path: string;
  handler: string;
  access: 'public' | 'authenticated';
}

type AccessFilter = 'all' | 'public' | 'authenticated';

export default function ApiRoutesPage() {
  const [routes, setRoutes] = useState<ApiRoute[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [access, setAccess] = useState<AccessFilter>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await monitorFetch(`/monitor/utilities/routes`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Routes endpoint returned ${response.status}`);
      setRoutes((await response.json()) as ApiRoute[]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load API routes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return routes.filter((route) => {
      if (access !== 'all' && route.access !== access) return false;
      return (
        !needle || `${route.method} ${route.path} ${route.handler}`.toLowerCase().includes(needle)
      );
    });
  }, [routes, search, access]);

  const publicCount = routes.filter((route) => route.access === 'public').length;
  const controllerCount = new Set(routes.map((route) => route.handler.split('.')[0])).size;

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="requests" size={22} />
          </span>
          <div>
            <h1>
              DukaanHub <span>API Routes</span>
            </h1>
            <p>Live inventory of registered HTTP endpoints</p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="chip">
            <Icon name="server" size={14} /> {controllerCount} controllers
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

      <MonitorNav active="routes" />

      {error ? (
        <div className="banner banner-error">
          <Icon name="alert" size={18} />
          <span>
            <strong>Request issue:</strong> {error}
          </span>
        </div>
      ) : null}

      <div className="banner banner-info">
        <Icon name="requests" size={18} />
        <span>
          Paths include the <strong>/api/v1</strong> global prefix. “Public” routes skip JWT
          authentication.
        </span>
      </div>

      <section className="stat-grid" aria-label="Route summary">
        <article className="card stat-card tone-info">
          <div className="stat-top">
            <span className="stat-label">Total routes</span>
            <span className="stat-icon">
              <Icon name="requests" />
            </span>
          </div>
          <div className="stat-value">{routes.length}</div>
          <div className="stat-sub">Registered handlers</div>
        </article>
        <article className="card stat-card tone-good">
          <div className="stat-top">
            <span className="stat-label">Public</span>
            <span className="stat-icon">
              <Icon name="check" />
            </span>
          </div>
          <div className="stat-value">{publicCount}</div>
          <div className="stat-sub">No JWT required</div>
        </article>
        <article className="card stat-card tone-warn">
          <div className="stat-top">
            <span className="stat-label">Authenticated</span>
            <span className="stat-icon">
              <Icon name="server" />
            </span>
          </div>
          <div className="stat-value">{routes.length - publicCount}</div>
          <div className="stat-sub">JWT / role guarded</div>
        </article>
        <article className="card stat-card tone-info">
          <div className="stat-top">
            <span className="stat-label">Controllers</span>
            <span className="stat-icon">
              <Icon name="node" />
            </span>
          </div>
          <div className="stat-value">{controllerCount}</div>
          <div className="stat-sub">Distinct controllers</div>
        </article>
      </section>

      <Panel
        title="Endpoint inventory"
        subtitle={`${filtered.length} of ${routes.length} routes shown`}
      >
        <div className="panel-body">
          <div className="metrics-toolbar">
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter by method, path or handler"
              aria-label="Filter API routes"
            />
            <div className="filter-row compact" role="group" aria-label="Filter by access">
              {(['all', 'public', 'authenticated'] as AccessFilter[]).map((option) => (
                <button
                  type="button"
                  key={option}
                  className={`filter-chip ${access === option ? 'active' : ''}`}
                  onClick={() => setAccess(option)}
                  aria-pressed={access === option}
                >
                  {option[0].toUpperCase() + option.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filtered.length ? (
          <div className="table-wrap">
              <table className="req-table">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th>Path</th>
                    <th>Access</th>
                    <th>Handler</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((route) => (
                    <tr key={`${route.method}:${route.path}`}>
                      <td>
                        <span className={`method method-${route.method.toLowerCase()}`}>
                          {route.method}
                        </span>
                      </td>
                      <td className="path" title={route.path}>
                        {route.path}
                      </td>
                      <td>
                        <span
                          className={`status-badge ${route.access === 'public' ? 'passed' : 'skipped'}`}
                        >
                          {route.access}
                        </span>
                      </td>
                      <td className="muted mono">{route.handler}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="panel-body">
              <p className="empty" style={{ margin: 0 }}>
                {loading ? 'Loading routes…' : 'No routes match the current filter.'}
              </p>
            </div>
          )}
      </Panel>

      <footer className="footer">
        <span>DukaanHub API routes · discovered from controller metadata</span>
        <span>
          Endpoint: <code>GET /api/v1/monitor/utilities/routes</code>
        </span>
      </footer>
    </main>
  );
}

