import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminScopeGuard } from './guards/admin-scope.guard';

function ctx(user: any, required: any[] | undefined) {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(required) } as unknown as Reflector;
  const settings = { list: jest.fn().mockResolvedValue({ admin_role_assignments: JSON.stringify([{ user_id: 'u-admin', scope: 'finance' }]) }) } as any;
  const guard = new AdminScopeGuard(reflector, settings);
  const context: any = {
    getType: () => 'http',
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  };
  return { guard, context, settings };
}

describe('AdminScopeGuard', () => {
  it('allows full admin when no scope required', async () => {
    const { guard, context } = ctx({ id: 'a', role: 'admin', roles: ['admin'] }, undefined);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('allows first-class finance role for finance scope', async () => {
    const { guard, context } = ctx({ id: 'f1', role: 'finance', roles: ['finance'] }, ['finance']);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('blocks finance role for all-only scope', async () => {
    const { guard, context } = ctx({ id: 'f1', role: 'finance', roles: ['finance'] }, ['all']);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses legacy admin_role_assignments for admin role', async () => {
    const { guard, context } = ctx({ id: 'u-admin', role: 'admin', roles: ['admin'], email: 'x@y.com' }, ['finance']);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
