export type MonitorRole = 'admin' | 'system_admin';

export interface MonitorAuthUser {
  sub: string;
  email: string;
  name: string;
  role: MonitorRole;
  sessionId: string;
}
