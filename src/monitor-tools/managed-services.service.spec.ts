import { ManagedServicesService } from './managed-services.service';

describe('ManagedServicesService', () => {
  function make() {
    const rows: any[] = [];
    const client: any = {
      monitorManagedService: {
        findMany: jest.fn(async () => rows),
        findUnique: jest.fn(async ({ where }: any) => rows.find(r => r.id === where.id) || null),
        findFirst: jest.fn(async ({ where }: any) => rows.find(r => r.id === where.id) || null),
        create: jest.fn(async ({ data }: any) => { rows.push({ ...data, created_at: new Date(), updated_at: new Date() }); return rows[rows.length-1]; }),
        update: jest.fn(async ({ where, data }: any) => { const i = rows.findIndex(r=>r.id===where.id); rows[i] = { ...rows[i], ...data, updated_at: new Date() }; return rows[i]; }),
        delete: jest.fn(async ({ where }: any) => { const i = rows.findIndex(r=>r.id===where.id); const [d]=rows.splice(i,1); return d; }),
      },
      $transaction: jest.fn(),
      $queryRawUnsafe: jest.fn(),
      $executeRawUnsafe: jest.fn(),
    };
    const monitorPrisma: any = { client };
    const audit: any = { log: jest.fn(async () => ({})) };
    const config: any = { get: jest.fn((k: string) => (k === 'monitorServiceControl.enabled' ? true : [])) };
    const svc = new ManagedServicesService(monitorPrisma, audit, config);
    return { svc, rows, audit, client };
  }

  it('creates and lists services', async () => {
    const { svc } = make();
    const created = await svc.create({ id: 'u1', name: 'Admin', role: 'system_admin' } as any, { name: 'API', runtime: 'pm2', service_name: 'api' });
    expect(created.name).toBe('API');
    const list = await svc.list();
    expect(list).toHaveLength(1);
    expect(list[0].runtime).toBe('pm2');
  });

  it('rejects invalid runtime', async () => {
    const { svc } = make();
    await expect(svc.create({ id: 'u1', name: 'Admin', role: 'system_admin' } as any, { name: 'X', runtime: 'bad' })).rejects.toThrow(/runtime/);
  });

  it('redacts secrets in serialized config', async () => {
    const { svc } = make();
    const created = await svc.create({ id: 'u1', name: 'Admin', role: 'system_admin' } as any, { name: 'Agent', runtime: 'remote-agent', config_json: { agentUrl: 'http://x', agentToken: 'secret' } });
    expect((created as any).config.agentToken).toBe('[REDACTED]');
  });
});
