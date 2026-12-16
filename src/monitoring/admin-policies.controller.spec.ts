import { AdminPoliciesController } from './admin-policies.controller';

const admin: any = { id: '11111111-1111-4111-8111-111111111111', name: 'Admin', email: 'a@x.com', role: 'admin', roles: ['admin'] };

describe('AdminPoliciesController', () => {
  it('creates a policy through the shared service and audit-logs it', async () => {
    const created = { id: 'p1', name: 'test', action_pattern: 'order.*', effect: 'deny', scope_type: 'role', scope_ids: ['seller'], enabled: true };
    const policies: any = {
      list: jest.fn().mockResolvedValue([created]),
      create: jest.fn().mockResolvedValue(created),
      setEnabled: jest.fn().mockResolvedValue({ ...created, enabled: false }),
      update: jest.fn(),
      remove: jest.fn().mockResolvedValue([]),
    };
    const audit: any = { log: jest.fn().mockResolvedValue({}) };
    const controller = new AdminPoliciesController(policies, audit);

    const result: any = await controller.create(admin, { name: 'test' });
    expect(result.policy.id).toBe('p1');
    expect(policies.create).toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ actorId: admin.id, action: 'policy.create', entityId: 'p1' }));
  });
});
