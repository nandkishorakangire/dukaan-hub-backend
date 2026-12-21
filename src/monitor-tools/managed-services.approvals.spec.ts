import { ManagedServicesService } from './managed-services.service';

describe('ManagedServicesService approvals/metrics', () => {
  function make() {
    const services: any[] = [{ id: 'svc1', name: 'API', slug: 'api', runtime: 'pm2', enabled: true, service_name: 'api' }];
    const approvals: any[] = [];
    const snapshots: any[] = [];
    const client: any = {
      monitorManagedService: {
        findMany: jest.fn(async () => services),
        findUnique: jest.fn(async ({ where }: any) => services.find(r => r.id === where.id) || null),
        findFirst: jest.fn(async ({ where }: any) => services.find(r => r.id === where.id) || null),
      },
      monitorServiceActionApproval: {
        create: jest.fn(async ({ data }: any) => { approvals.push({ ...data }); return data; }),
        findMany: jest.fn(async () => approvals),
        findUnique: jest.fn(async ({ where }: any) => approvals.find(a => a.id === where.id) || null),
        findFirst: jest.fn(async ({ where }: any) => approvals.find(a => a.id === where.id) || null),
        update: jest.fn(async ({ where, data }: any) => { const a = approvals.find(x=>x.id===where.id); Object.assign(a,data); return a; }),
      },
      monitorServiceMetricSnapshot: {
        create: jest.fn(async ({ data }: any) => { snapshots.push(data); return data; }),
        findMany: jest.fn(async () => snapshots),
      },
      $transaction: jest.fn(), $queryRawUnsafe: jest.fn(), $executeRawUnsafe: jest.fn(),
    };
    const svc = new ManagedServicesService({ client } as any, { log: jest.fn(async()=>({})) } as any, { get: jest.fn(() => true) } as any);
    (svc as any).action = jest.fn(async () => ({ ok: true, action: 'restart' }));
    return { svc, approvals, snapshots };
  }

  it('creates, approves and executes approval', async () => {
    const { svc, approvals } = make();
    const actor: any = { id: 'u1', role: 'system_admin', name: 'A' };
    const req = await svc.requestApproval(actor, 'svc1', 'restart' as any, 'need restart');
    expect(req.status).toBe('pending');
    await svc.approve(actor, req.id);
    expect(approvals[0].status).toBe('approved');
    const exec = await svc.executeApproval(actor, req.id);
    expect((exec as any).result.ok).toBe(true);
  });

  it('records metric snapshots', async () => {
    const { svc, snapshots } = make();
    await svc.recordMetricSnapshot('svc1', { ok: true });
    expect(snapshots.length).toBe(1);
    expect(snapshots[0].service_id).toBe('svc1');
  });
});
