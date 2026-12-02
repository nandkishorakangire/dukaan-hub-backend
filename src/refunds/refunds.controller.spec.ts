import { RefundsController } from './refunds.controller';

function build() {
  const refunds = { adminList: jest.fn(), getById: jest.fn(), create: jest.fn(), update: jest.fn(), approve: jest.fn(), reject: jest.fn(), retry: jest.fn(), retryFailedProviderRefunds: jest.fn() };
  const audit = { log: jest.fn() };
  const controller = new RefundsController(refunds as any, audit as any);
  return { controller, refunds, audit };
}

describe('RefundsController', () => {
  it('creates refund and logs audit', async () => {
    const { controller, refunds, audit } = build();
    refunds.create.mockResolvedValue({ id: 'r1' });
    const user = { id: 'u1', name: 'Admin', role: 'admin' } as any;

    await controller.create(user, { order_id: 'o1', payment_id: 'p1', amount: 10 } as any);

    expect(refunds.create).toHaveBeenCalledWith({ order_id: 'o1', payment_id: 'p1', amount: 10 }, user);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'refund.create', entityType: 'refund', entityId: 'r1' }));
  });

  it('batch retries failed provider refunds and logs audit', async () => {
    const { controller, refunds, audit } = build();
    refunds.retryFailedProviderRefunds.mockResolvedValue({ requested: 2, results: [] });
    const user = { id: 'u1', name: 'Admin', role: 'admin' } as any;

    const result = await controller.retryFailed(user, { limit: 10 } as any);

    expect(refunds.retryFailedProviderRefunds).toHaveBeenCalledWith(user, 10);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'refund.retry_failed_batch' }));
    expect(result.requested).toBe(2);
  });
});
