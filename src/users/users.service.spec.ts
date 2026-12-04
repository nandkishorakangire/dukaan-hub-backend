import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

function buildService() {
  const tx = {
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    user: { update: jest.fn() },
  };
  const prisma = {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    refreshToken: {
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(async (ops: any[]) => Promise.all(ops.map((op) => op))),
  } as any;

  const service = new UsersService(prisma as PrismaService, {} as JwtService, {} as ConfigService, { resolvePublicAssetUrl: jest.fn() } as any);
  return { service, prisma, tx };
}

describe('UsersService.adminUpdate', () => {
  it('revokes refresh tokens when disabling a user', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'buyer' });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });
    prisma.user.update.mockResolvedValue({ id: 'u1', is_disabled: true });

    const result = await service.adminUpdate('u1', { is_disabled: true } as any);

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { user_id: 'u1', revoked_at: null },
      data: { revoked_at: expect.any(Date) },
    });
    expect(prisma.user.update).toHaveBeenCalled();
    expect(result).toEqual({ id: 'u1', is_disabled: true });
  });

  it('updates user without revoking tokens when not disabling', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'buyer' });
    prisma.user.update.mockResolvedValue({ id: 'u1', name: 'New Name' });

    const result = await service.adminUpdate('u1', { name: 'New Name' } as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(result).toEqual({ id: 'u1', name: 'New Name' });
  });
});
