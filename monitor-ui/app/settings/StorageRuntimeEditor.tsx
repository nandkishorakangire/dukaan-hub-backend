'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { monitorFetch } from '../lib/monitor-auth';

interface RuntimeItem {
  key: string;
  label: string;
  secret: boolean;
  configured: boolean;
  value: string | null;
}

interface RuntimeResponse {
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
  secretStorageEnabled: boolean;
  items: RuntimeItem[];
}

interface HistoryItem {
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
  keys: string[];
}

/**
 * Runtime storage settings editor.
 *
 * Values are write-only: existing values are never fetched into the inputs.
 * An empty input keeps the current value; "Clear override" falls back to env.
 */
export default function StorageRuntimeEditor() {
  const [data, setData] = useState<RuntimeResponse | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = useMemo(
    () => data?.items.find((item) => item.key === key),
    [data, key],
  );

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const response = await monitorFetch('/monitor/settings/storage-runtime');
      if (!response.ok) throw new Error(`Unable to load runtime storage settings (${response.status})`);
      setData((await response.json()) as RuntimeResponse);

      const historyResponse = await monitorFetch('/monitor/settings/storage-runtime/history');
      if (historyResponse.ok) {
        const historyData = (await historyResponse.json()) as { items?: HistoryItem[] };
        setHistory(historyData.items ?? []);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load runtime storage settings');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(clear = false) {
    if (!key) {
      setError('Choose a storage key.');
      return;
    }
    if (!clear && !value.trim()) {
      setError('Enter a new value. Existing values are never reused.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await monitorFetch('/monitor/settings/storage-runtime', {
        method: 'PATCH',
        body: JSON.stringify({ key, value: clear ? undefined : value, clear }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || `Unable to update ${key} (${response.status})`);
      }
      setData((await response.json()) as RuntimeResponse);
      setMessage(clear ? `Cleared ${key}; env value applies again.` : `Updated ${key}.`);
      setValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update storage setting');
    } finally {
      setBusy(false);
    }
  }

  async function rollback(version: number) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await monitorFetch('/monitor/settings/storage-runtime/rollback', {
        method: 'POST',
        body: JSON.stringify({ version }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || `Unable to roll back to ${version} (${response.status})`);
      }
      setData((await response.json()) as RuntimeResponse);
      setMessage(`Rolled back to version ${version}.`);
      setValue('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to roll back storage setting');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card panel" style={{ marginBottom: 16 }}>
      <header className="panel-head">
        <div>
          <h2>Runtime storage configuration</h2>
          <p>
            System-admin only. Applied without a restart. Existing values are never shown or
            re-used; leave the input blank to keep the current value.
          </p>
        </div>
      </header>

      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="form-grid">
          <label className="form-field">
            <span>Storage key</span>
            <select
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setValue('');
              }}
              aria-label="Runtime storage key"
            >
              <option value="">Choose a key...</option>
              {(data?.items ?? []).map((item) => (
                <option key={item.key} value={item.key}>
                  {item.key}
                  {item.configured ? ' (override set)' : ''}
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <label className="form-field">
              <span>{selected.secret ? 'New secret value' : 'New value'}</span>
              <input
                type={selected.secret ? 'password' : 'text'}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder={selected.secret ? 'Write-only secret' : 'New value'}
                autoComplete="new-password"
                aria-label="New runtime storage value"
              />
            </label>
          ) : (
            <div />
          )}
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => void save(false)}
            disabled={busy || !key}
          >
            Apply without restart
          </button>
          <button
            type="button"
            className="refresh-btn"
            onClick={() => void save(true)}
            disabled={busy || !key || !selected?.configured}
          >
            Clear override
          </button>
        </div>

        <div className="muted" style={{ fontSize: 12 }}>
          Version {data?.version ?? 0} · updated {data?.updatedAt ?? 'never'} by{' '}
          {data?.updatedBy ?? '—'} · secret storage{' '}
          {data?.secretStorageEnabled ? 'enabled' : 'disabled (credentials cannot be saved)'}
        </div>

        {history.length ? (
          <div>
            <h3 style={{ fontSize: 13, margin: '4px 0 8px' }}>Version history</h3>
            <ul style={{ display: 'grid', gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
              {history.map((item) => (
                <li
                  key={item.version}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    border: '1px solid #e5e7eb',
                    borderRadius: 8,
                    padding: '8px 10px',
                    fontSize: 12,
                  }}
                >
                  <span>
                    <strong>{item.version}</strong> · {item.updatedAt ?? '—'} ·{' '}
                    {item.updatedBy ?? '—'} · {item.keys.join(', ') || 'no keys'}
                  </span>
                  <button
                    type="button"
                    className="refresh-btn"
                    onClick={() => void rollback(item.version)}
                    disabled={busy}
                  >
                    Rollback
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {message ? <div className="banner banner-info" style={{ marginBottom: 0 }}>{message}</div> : null}
        {error ? <div className="banner banner-error" style={{ marginBottom: 0 }}>{error}</div> : null}
      </div>
    </section>
  );
}
