'use client';

import { useState } from 'react';

interface EditableItem {
  key: string;
  value: string;
  editable?: boolean;
}

interface EditableResponse {
  items?: EditableItem[];
  allowlistKeys?: string[];
  allowlistPrefixes?: string[];
}

export default function EditableConfigEditor({ api }: { api: string }) {
  const [token, setToken] = useState('');
  const [items, setItems] = useState<EditableItem[]>([]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const headers = () => ({
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  });

  async function load() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${api}/monitor/settings/editable`, { headers: headers(), cache: 'no-store' });
      if (!response.ok) throw new Error(`Unable to load editable settings (${response.status})`);
      const data = (await response.json()) as EditableResponse;
      setItems(data.items ?? []);
      setMessage(`Loaded ${data.items?.length ?? 0} allowlisted non-secret setting(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load editable settings');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!key.trim()) {
      setError('Choose or enter an allowlisted key.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`${api}/monitor/settings/editable`, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ key: key.trim(), value }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || `Unable to save setting (${response.status})`);
      }
      setMessage(`Saved ${key.trim()}. Sensitive keys cannot be edited here.`);
      setValue('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save setting');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <h2>Audited editable configuration</h2>
      <p className="muted">
        Admin-only allowlisted non-secret keys. Secrets remain environment/production-secret-manager only.
      </p>
      <div style={{ display: 'grid', gap: 10, maxWidth: 760 }}>
        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="Admin bearer token"
          autoComplete="off"
          aria-label="Admin bearer token"
        />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="ghost-btn" onClick={() => void load()} disabled={busy || !token}>
            Load editable keys
          </button>
        </div>
        <input
          list="editable-setting-keys"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder="Allowlisted key"
          aria-label="Editable setting key"
        />
        <datalist id="editable-setting-keys">
          {items.map((item) => (
            <option key={item.key} value={item.key} />
          ))}
        </datalist>
        {items.length ? (
          <select value={key} onChange={(event) => setKey(event.target.value)} aria-label="Choose editable key">
            <option value="">Choose loaded key...</option>
            {items.map((item) => (
              <option key={item.key} value={item.key}>
                {item.key}
              </option>
            ))}
          </select>
        ) : null}
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="New value"
          aria-label="Editable setting value"
          rows={3}
        />
        <button type="button" onClick={() => void save()} disabled={busy || !token || !key.trim()}>
          Save audited change
        </button>
      </div>
      {message ? <p className="banner banner-info">{message}</p> : null}
      {error ? <p className="banner banner-error">{error}</p> : null}
    </section>
  );
}
