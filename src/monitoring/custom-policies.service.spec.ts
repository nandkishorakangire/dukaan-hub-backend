import { CustomPoliciesService, actionMatchesPolicy, evaluatePolicies, CustomPolicy } from './custom-policies.service';
import { extractPolicySubject, CustomPolicyGuard } from './custom-policy.guard';

const policy = (overrides: Partial<CustomPolicy>): CustomPolicy => ({
  id: 'p1',
  name: 'test',
  enabled: true,
  action_pattern: 'order.*',
  effect: 'deny',
  scope_type: 'global',
  scope_ids: [],
  created_at: new Date(0).toISOString(),
  updated_at: new Date(0).toISOString(),
  ...overrides,
});

describe('actionMatchesPolicy', () => {
  it('matches exact, prefix-wildcard, and global patterns', () => {
    expect(actionMatchesPolicy('*', 'payment.create')).toBe(true);
    expect(actionMatchesPolicy('order.*', 'order.status.update')).toBe(true);
    expect(actionMatchesPolicy('order.*', 'payment.create')).toBe(false);
    expect(actionMatchesPolicy('order.create', 'order.create')).toBe(true);
    expect(actionMatchesPolicy('order.create', 'order.cancel')).toBe(false);
  });
});

describe('evaluatePolicies', () => {
  it('denies by user, role, marketplace, product and service scopes', () => {
    const subject = {
      actorId: 'u1',
      actorRoles: ['seller'],
      marketplaceIds: ['m1'],
      productIds: ['prod1'],
      serviceIds: ['svc1'],
      amount: 500,
    };
    expect(evaluatePolicies([policy({ scope_type: 'user', scope_ids: ['u1'] })], 'order.create', subject)).toHaveLength(1);
    expect(evaluatePolicies([policy({ scope_type: 'user', scope_ids: ['u2'] })], 'order.create', subject)).toHaveLength(0);
    expect(evaluatePolicies([policy({ scope_type: 'role', scope_ids: ['seller'] })], 'order.create', subject)).toHaveLength(1);
    expect(evaluatePolicies([policy({ scope_type: 'marketplace', scope_ids: ['m1'] })], 'order.create', subject)).toHaveLength(1);
    expect(evaluatePolicies([policy({ scope_type: 'product', scope_ids: ['prod1'] })], 'order.create', subject)).toHaveLength(1);
    expect(evaluatePolicies([policy({ scope_type: 'service', scope_ids: ['svc1'] })], 'order.create', subject)).toHaveLength(1);
    expect(evaluatePolicies([policy({ enabled: false })], 'order.create', subject)).toHaveLength(0);
  });

  it('enforces amount limits only when an amount is present', () => {
    const p = policy({ effect: 'limit', max_amount: 1000 });
    expect(evaluatePolicies([p], 'order.create', { actorId: 'u1', actorRoles: [], marketplaceIds: [], productIds: [], serviceIds: [], amount: 1500 })).toHaveLength(1);
    expect(evaluatePolicies([p], 'order.create', { actorId: 'u1', actorRoles: [], marketplaceIds: [], productIds: [], serviceIds: [], amount: 500 })).toHaveLength(0);
    expect(evaluatePolicies([p], 'order.create', { actorId: 'u1', actorRoles: [], marketplaceIds: [], productIds: [], serviceIds: [] })).toHaveLength(0);
  });
});

describe('CustomPoliciesService', () => {
  it('persists create/update/disable/delete through app settings', async () => {
    let stored = '';
    const db: any = {
      findMany: jest.fn(async () => (stored ? [{ key: 'custom_access_policies', value: stored }] : [])),
      upsert: jest.fn(async (_m: string, args: any) => { stored = args.update?.value ?? args.create?.value; return {}; }),
    };
    const service = new CustomPoliciesService(db);

    const created = await service.create({ name: 'Block seller orders', action_pattern: 'order.*', effect: 'deny', scope_type: 'role', scope_ids: ['seller'] }, 'ops@x');
    expect(created.enabled).toBe(true);
    expect(JSON.parse(stored)).toHaveLength(1);

    const disabled = await service.setEnabled(created.id, false);
    expect(disabled.enabled).toBe(false);

    await expect(service.create({ name: '', action_pattern: 'order.*', effect: 'deny', scope_type: 'global', scope_ids: [] })).rejects.toThrow('name is required');
    await expect(service.create({ name: 'x', action_pattern: 'order.*', effect: 'deny', scope_type: 'user', scope_ids: [] })).rejects.toThrow('scope_ids is required');

    await service.remove(created.id);
    expect(await service.list(true)).toEqual([]);
  });
});

describe('extractPolicySubject', () => {
  it('collects actor, marketplace/product ids and amount from a request', () => {
    const subject = extractPolicySubject({
      user: { id: 'u1', role: 'seller', roles: ['seller'] },
      originalUrl: '/api/v1/marketplaces/m1/products',
      params: {},
      body: { product_id: 'prod1', amount: 250 },
    });
    expect(subject.actorId).toBe('u1');
    expect(subject.actorRoles).toContain('seller');
    expect(subject.marketplaceIds).toContain('m1');
    expect(subject.productIds).toContain('prod1');
    expect(subject.amount).toBe(250);
  });
});

describe('CustomPolicyGuard', () => {
  const ctxFor = (req: any) =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => req }),
    }) as any;

  it('never blocks policy-management or monitor paths (no self-lockout)', async () => {
    const service: any = { list: jest.fn().mockResolvedValue([policy({ action_pattern: '*' })]) };
    const guard = new CustomPolicyGuard(service);
    await expect(guard.canActivate(ctxFor({ method: 'POST', originalUrl: '/api/v1/admin/policies', user: { id: 'u1', role: 'admin' }, params: {}, body: {} }))).resolves.toBe(true);
    await expect(guard.canActivate(ctxFor({ method: 'POST', originalUrl: '/api/v1/monitor/policies', params: {}, body: {} }))).resolves.toBe(true);
    expect(service.list).not.toHaveBeenCalled();
  });

  it('blocks a matching deny policy on normal API paths', async () => {
    const service: any = { list: jest.fn().mockResolvedValue([policy({ action_pattern: 'order.*' })]) };
    const guard = new CustomPolicyGuard(service);
    await expect(
      guard.canActivate(ctxFor({ method: 'POST', originalUrl: '/api/v1/orders', user: { id: 'u1', role: 'buyer' }, params: {}, body: {} })),
    ).rejects.toThrow('Blocked by policy');
  });
});
