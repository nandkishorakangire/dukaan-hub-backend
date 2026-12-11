'use client';

import { useState } from 'react';
import { monitorFetch } from '../lib/monitor-auth';

interface EditableItem {
  key: string;
  value: string;
  editable?: boolean;
}

interface EditableResponse {
  items?: EditableItem[];
}

export default function EditableConfigEditor() {
  const [items, setItems] = useState<EditableItem[]>([]);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await monitorFetch('/monitor/settings/editable');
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
    if (!key.trim()) { setError('Choose or enter an allowlisted key.'); return; }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await monitorFetch('/monitor/settings/editable', {
        method: 'PATCH',
        body: JSON.stringify({ key: key.trim(), value }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || `Unable to save setting (${response.status})`);
      }
      setMessage(`Saved ${key.trim()}.`);
      setValue('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save setting');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card panel" style={{ marginBottom: 16 }}>
      <header className="panel-head">
        <div>
          <h2>Audited editable configuration</h2>
          <p>Admin-only allowlisted non-secret keys. Secrets remain in environment/secret manager only.</p>
        </div>
      </header>
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div className="form-actions">
          <button type="button" className="refresh-btn" onClick={() => void load()} disabled={busy}>{busy ? 'Loading...' : 'Load editable keys'}</button>
        </div>
        <div className="form-grid">
          <label className="form-field">
            <span>Key</span>
            <input list="editable-setting-keys" value={key} onChange={(event) => setKey(event.target.value)} placeholder="Allowlisted key" aria-label="Editable setting key" />
            <datalist id="editable-setting-keys">{items.map((item) => <option key={item.key} value={item.key} />)}</datalist>
          </label>
          {items.length ? (
            <label className="form-field">
              <span>Loaded keys</span>
              <select value={key} onChange={(event) => setKey(event.target.value)} aria-label="Choose editable key">
                <option value="">Choose loaded key...</option>
                {items.map((item) => <option key={item.key} value={item.key}>{item.key}</option>)}
              </select>
            </label>
          ) : <div />}
        </div>
        <label className="form-field">
          <span>New value</span>
          <textarea value={value} onChange={(event) => setValue(event.target.value)} placeholder="New value" aria-label="Editable setting value" rows={3} />
        </label>
        <div className="form-actions">
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy || !key.trim()}>Save audited change</button>
        </div>
        {message ? <div className="banner banner-info" style={{ marginBottom: 0 }}>{message}</div> : null}
        {error ? <div className="banner banner-error" style={{ marginBottom: 0 }}>{error}</div> : null}
      </div>
    </section>
  );
}