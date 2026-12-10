export class DbGatewayClient {
  constructor(private readonly baseUrl: string, private readonly token?: string) {}

  async query<T = any>(dbPath: string, sql: string, params: any[] = [], mode: 'read' | 'write' = 'read'): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/query`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      body: JSON.stringify({ path: dbPath, sql, params, mode }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) throw new Error(data?.error || `DB gateway error ${res.status}`);
    return data.result as T;
  }

  async health() {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/health`, {
      headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
    });
    return res.json();
  }
}
