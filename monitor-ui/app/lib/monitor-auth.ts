export type MonitorRole = 'admin' | 'system_admin';
export type MonitorUser = { id: string; email: string; name: string; role: MonitorRole; is_active: boolean; last_login_at?: string | null; created_at?: string; updated_at?: string };

const ACCESS_KEY = 'monitor_access_token';
const REFRESH_KEY = 'monitor_refresh_token';
const USER_KEY = 'monitor_user';

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
export const API = `${API_BASE}/api/v1`;

export function getAccessToken() { if (typeof window === 'undefined') return ''; return localStorage.getItem(ACCESS_KEY) || ''; }
export function getRefreshToken() { if (typeof window === 'undefined') return ''; return localStorage.getItem(REFRESH_KEY) || ''; }
export function getStoredUser(): MonitorUser | null { if (typeof window === 'undefined') return null; try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; } }
export function setSession(data: { accessToken: string; refreshToken?: string; user?: MonitorUser }) {
  localStorage.setItem(ACCESS_KEY, data.accessToken);
  if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken);
  if (data.user) localStorage.setItem(USER_KEY, JSON.stringify(data.user));
}
export function clearSession() { localStorage.removeItem(ACCESS_KEY); localStorage.removeItem(REFRESH_KEY); localStorage.removeItem(USER_KEY); }

export async function monitorFetch(path: string, init: RequestInit = {}) {
  const token = getAccessToken();
  const headers = new Headers(init.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  let res = await fetch(`${API}${path}`, { ...init, headers, cache: 'no-store' });
  if (res.status === 401) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      const headers2 = new Headers(init.headers || {});
      headers2.set('Authorization', `Bearer ${getAccessToken()}`);
      if (!headers2.has('Content-Type') && init.body) headers2.set('Content-Type', 'application/json');
      res = await fetch(`${API}${path}`, { ...init, headers: headers2, cache: 'no-store' });
    } else {
      clearSession();
      if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
        window.location.replace('/monitor/login/');
      }
    }
  }
  return res;
}

async function tryRefresh() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API}/monitor/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }), cache: 'no-store' });
    if (!res.ok) { clearSession(); return false; }
    const data = await res.json();
    if (data.accessToken) { setSession({ accessToken: data.accessToken, refreshToken: data.refreshToken }); return true; }
  } catch {}
  clearSession();
  return false;
}

export async function monitorJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await monitorFetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as any)?.message || `Request failed (${res.status})`);
  return body as T;
}
