import { DisputeStatus } from '@prisma/client';
import { DisputesService } from './disputes.service';

function build() {
  const prisma = {
    dispute: { findMany: jest.fn(), count: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    order: { update: jest.fn() },
  } as any;
  const db: any = {
    findMany: jest.fn((m: string, a: any) => prisma[m].findMany(a)),
    count: jest.fn((m: string, a: any) => prisma[m].count(a)),
    create: jest.fn((m: string, a: any) => prisma[m].create(a)),
    findOne: jest.fn((m: string, a: any) => prisma[m].findUnique(a)),
    updateOne: jest.fn((m: string, a: any) => prisma[m].update(a)),
    transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
  };
  const settings = { list: jest.fn().mockResolvedValue({}) } as any;
  const uploads = { save: jest.fn() } as any;
  return { service: new DisputesService(db as any, settings, uploads), prisma, db, settings, uploads };
}

describe('DisputesService', () => {
  it('creates a dispute record', async () => {
    const { service, prisma } = build();
    prisma.dispute.create.mockResolvedValue({ id: 'd1', status: DisputeStatus.open });

    const result = await service.create({ order_id: 'o1', amount: 100, reason: 'test' } as any, 'admin1');

    expect(prisma.dispute.create).toHaveBeenCalled();
    expect(result.id).toBe('d1');
  });

  it('marks dispute resolved on won/lost/closed', async () => {
    const { service, prisma } = build();
    prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', status: DisputeStatus.open });
    prisma.dispute.update.mockResolvedValue({ id: 'd1', status: DisputeStatus.won });

    await service.update('d1', { status: DisputeStatus.won } as any, 'admin1');

    expect(prisma.dispute.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ resolved_by_id: 'admin1', resolved_at: expect.any(Date) }),
    }));
  });

  it('lost dispute does not auto-cancel order', async () => {
    const { service, prisma } = build();
    prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', status: DisputeStatus.open });
    prisma.dispute.update.mockResolvedValue({ id: 'd1', status: DisputeStatus.lost });

    await service.update('d1', { status: DisputeStatus.lost } as any, 'admin1');

    expect(prisma.order.update).not.toHaveBeenCalled();
  });
});
  it('SLA check flags open overdue disputes', async () => {
    const { service, prisma } = build();
    prisma.dispute.findMany.mockResolvedValue([{ id: 'd1', status: DisputeStatus.open, evidence_due_at: new Date('2020-01-01') }]);
    prisma.dispute.update.mockResolvedValue({});

    const result = await service.runSlaCheck('admin1');

    expect(result.overdue).toBe(1);
    expect(result.flagged_needs_evidence).toBe(1);
    expect(prisma.dispute.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { status: DisputeStatus.needs_evidence } });
  });

  it('blocks evidence type disabled by policy', async () => {
    const { service, prisma, settings } = build();
    settings.list.mockResolvedValue({ dispute_evidence_text_enabled: 'false' });
    prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', status: DisputeStatus.open, metadata: {}, order: { marketplace: { owner_id: 's1' } } });

    await expect(service.addEvidence('d1', { type: 'text', content: 'hi' } as any, { id: 'admin1', role: 'admin', roles: ['admin'] } as any)).rejects.toThrow('disabled by policy');
  });

  it('blocks seller evidence when seller evidence is disabled by policy', async () => {
    const { service, prisma, settings } = build();
    settings.list.mockResolvedValue({ dispute_seller_evidence_enabled: 'false' });
    prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', status: DisputeStatus.open, metadata: {}, order: { marketplace: { owner_id: 's1' } } });
    await expect(service.addEvidence('d1', { type: 'text', content: 'hi' } as any, { id: 's1', role: 'seller', roles: ['seller'] } as any)).rejects.toThrow('disabled by policy');
  });

  it('blocks seller evidence type not permitted by policy', async () => {
    const { service, prisma, settings } = build();
    settings.list.mockResolvedValue({ dispute_seller_evidence_enabled: 'true', dispute_seller_evidence_types: 'text' });
    prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', status: DisputeStatus.open, metadata: {}, order: { marketplace: { owner_id: 's1' } } });
    await expect(service.addEvidence('d1', { type: 'image', content: 'hi' } as any, { id: 's1', role: 'seller', roles: ['seller'] } as any)).rejects.toThrow('not permitted');
  });
