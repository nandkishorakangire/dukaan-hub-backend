import { AuditService } from './audit.service';
import { Role } from '@prisma/client';

function buildService() {
  const prisma = {
    auditLog: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
  } as any;
  const db: any = {
    create: jest.fn((model: string, args: any) => prisma[model].create(args)),
    findMany: jest.fn((model: string, args: any) => prisma[model].findMany(args)),
    count: jest.fn((model: string, args: any) => prisma[model].count(args)),
    transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const settings = { list: jest.fn().mockResolvedValue({}) } as any;
  const service = new AuditService(db as any, settings);
  return { service, prisma, db, settings };
}

const adminUser = { id: 'u1', name: 'Admin', email: 'a@a.com', role: Role.admin, roles: [Role.admin] } as any;

describe('AuditService', () => {
  it('logs an audit entry with actor/source defaults', async () => {
    const { service, db } = buildService();
    (db.create as jest.Mock).mockResolvedValue({ id: 'a1' });

    await service.log({
      actorId: 'u1',
      actorName: 'Admin',
      action: 'user.update',
      entityType: 'user',
      entityId: 'u2',
      details: { is_disabled: true } as any,
    });

    expect(db.create).toHaveBeenCalledWith('auditLog', {
      data: {
        actor_id: 'u1',
        actor_name: 'Admin',
        actor_type: 'admin',
        source: 'api',
        request_id: null,
        action: 'user.update',
        entity_type: 'user',
        entity_id: 'u2',
        details: { is_disabled: true },
      },
    });
  });

  it('lists audit logs with pagination and scope', async () => {
    const { service, db } = buildService();
    (db.findMany as jest.Mock).mockResolvedValue([{ id: 'a1' }]);
    (db.count as jest.Mock).mockResolvedValue(1);

    const result = await service.list(adminUser, { page: 1, limit: 20, entityType: 'user', entityId: 'u2', requestId: 'req-9' });

    expect(db.findMany).toHaveBeenCalled();
    expect((db.findMany as jest.Mock).mock.calls[0][1].where).toMatchObject({
      entity_type: 'user',
      entity_id: 'u2',
      request_id: 'req-9',
    });
    expect(result.meta.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.scope).toBe('all');
  });
});