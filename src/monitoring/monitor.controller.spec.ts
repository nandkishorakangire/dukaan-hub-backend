import { MonitorController } from './monitor.controller';

const NOW = new Date();

function buildController() {
  const db: any = {
    $queryRawUnsafe: jest.fn(async (sql: string) => {
      if (sql.includes('date_trunc')) {
        return [{ bucket: NOW, total: 120, failures: 30, server_errors: 12, avg_duration_ms: 42.6 }];
      }
      if (sql.includes('AS failed_attempts')) return [{ ip: '203.0.113.9', failed_attempts: 14 }];
      if (sql.includes('status_class')) return [{ status_class: '2xx', total: 90 }, { status_class: '5xx', total: 12 }];
      if (sql.includes('actor_id, actor_name')) return [{ actor_id: 'u1', actor_name: 'Buyer', actor_type: 'buyer', total: 50, failures: 2 }];
      if (sql.includes('SELECT action,')) return [{ action: 'order.create', total: 40, failures: 1 }];
      if (sql.includes("details->>'ip'")) return [{ ip: '203.0.113.9', total: 80, failures: 20 }];
      return [];
    }),
  };
  const ipBlocklist: any = {
    list: jest.fn().mockResolvedValue([{ ip: '203.0.113.9', blocked_at: NOW.toISOString() }]),
    block: jest.fn().mockResolvedValue([{ ip: '203.0.113.9', blocked_at: NOW.toISOString() }]),
    unblock: jest.fn().mockResolvedValue([]),
  };
  const audit: any = { log: jest.fn().mockResolvedValue({ id: 'a1' }) };
  const controller = new MonitorController(
    db,
    { snapshot: () => ({ failures: 0 }) } as any,
    {} as any,
    { get: () => undefined } as any,
    {
      primaryProvider: 'postgresql',
      replicaEnabled: false,
      replicaProvider: undefined,
      replica: null,
      primary: { $queryRaw: async () => [] },
    } as any,
    { getLastSyncResult: () => null } as any,
    ipBlocklist,
    audit,
    { list: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(), setEnabled: jest.fn(), remove: jest.fn() } as any,
    { record: jest.fn(), capture: jest.fn() } as any,
  );
  return { controller, db, ipBlocklist, audit };
}

describe('MonitorController analytics/security', () => {
  it('builds persistent analytics and alerts from audit_logs', async () => {
    const { controller } = buildController();

    const result: any = await controller.analytics('24', 'hour');

    expect(result.status).toBe('ok');
    expect(result.series[0]).toMatchObject({ total: 120, failures: 30, server_errors: 12, avg_duration_ms: 43 });
    expect(result.by_status_class[0]).toEqual({ status_class: '2xx', total: 90 });
    expect(result.failed_auth_by_ip[0]).toEqual({ ip: '203.0.113.9', failed_attempts: 14 });
    expect(result.rate_limit).toMatchObject({ window_seconds: 60, requests_per_window: 120 });
    expect(result.alerts.map((a: any) => a.rule)).toEqual(
      expect.arrayContaining(['request_failures_1h', 'server_errors', 'failed_auth_by_ip']),
    );
  });

  it('blocks an IP through the security endpoint and writes an audit entry', async () => {
    const { controller, ipBlocklist, audit } = buildController();
    const req: any = { monitorUser: { sub: '33333333-3333-4333-8333-333333333333', name: 'Ops', email: 'ops@dukaanhub.local', role: 'system_admin' } };

    const result: any = await controller.blockIp(req, { ip: '203.0.113.9', reason: 'abuse' });

    expect(ipBlocklist.block).toHaveBeenCalledWith('203.0.113.9', expect.objectContaining({ reason: 'abuse' }));
    expect(result.blocked).toHaveLength(1);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'security.ip_block', entityType: 'ip_blocklist', entityId: '203.0.113.9' }));
  });
});
