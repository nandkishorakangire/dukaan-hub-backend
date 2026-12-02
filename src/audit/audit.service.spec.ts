import { AuditService } from './audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { Role } from '@prisma/client';

function buildService() {
  const prisma = {
    auditLog: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn(),
  } as unknown as PrismaService & {
    auditLog: { create: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    $transaction: jest.Mock;
  };
  prisma.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
  const settings = { list: jest.fn().mockResolvedValue({}) } as any;
  const service = new AuditService(prisma as unknown as PrismaService, settings);
  return { service, prisma, settings };
}

const adminUser = { id: 'u1', name: 'Admin', email: 'a@a.com', role: Role.admin, roles: [Role.admin] } as any;

describe('AuditService', () => {
  it('logs an audit entry with actor/source defaults', async () => {
    const { service, prisma } = buildService();
    prisma.auditLog.create.mockResolvedValue({ id: 'a1' });

    await service.log({
      actorId: 'u1',
      actorName: 'Admin',
      action: 'user.update',
      entityType: 'user',
      entityId: 'u2',
      details: { is_disabled: true } as any,
    });

    expect(prisma.auditLog.create).toHaveBeenCalledWith({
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
    const { service, prisma } = buildService();
    prisma.auditLog.findMany.mockResolvedValue([{ id: 'a1' }]);
    prisma.auditLog.count.mockResolvedValue(1);

    const result = await service.list(adminUser, { page: 1, limit: 20, entityType: 'user' });

    expect(prisma.auditLog.findMany).toHaveBeenCalled();
    expect(result.meta.total).toBe(1);
    expect(result.data).toHaveLength(1);
    expect(result.scope).toBe('all');
  });
});
