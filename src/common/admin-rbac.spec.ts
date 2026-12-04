import { Role } from '@prisma/client';
import { isAdmin, isFullAdmin, hasRole } from './types/authenticated-user';

describe('admin RBAC helpers', () => {
  const base = { id: 'u1', email: 'a@b.com', name: 'U', role: Role.admin, roles: [Role.admin] } as any;
  it('treats admin as admin and full admin', () => {
    expect(isAdmin(base)).toBe(true);
    expect(isFullAdmin(base)).toBe(true);
  });
  it('treats finance as admin-group but not full admin', () => {
    const u = { ...base, role: 'finance', roles: ['finance'] } as any;
    expect(isAdmin(u)).toBe(true);
    expect(isFullAdmin(u)).toBe(false);
  });
  it('treats support as admin-group but not full admin', () => {
    const u = { ...base, role: 'support', roles: ['support'] } as any;
    expect(isAdmin(u)).toBe(true);
    expect(isFullAdmin(u)).toBe(false);
  });
  it('does not treat buyer as admin', () => {
    const u = { ...base, role: Role.buyer, roles: [Role.buyer] } as any;
    expect(isAdmin(u)).toBe(false);
  });
});
