import { DisputesController } from './disputes.controller';

function build() {
  const disputes = { adminList: jest.fn(), getById: jest.fn(), create: jest.fn(), update: jest.fn() };
  const audit = { log: jest.fn() };
  const controller = new DisputesController(disputes as any, audit as any, { save: jest.fn() } as any);
  return { controller, disputes, audit };
}

describe('DisputesController', () => {
  it('creates dispute and logs audit', async () => {
    const { controller, disputes, audit } = build();
    disputes.create.mockResolvedValue({ id: 'd1' });
    const user = { id: 'u1', name: 'Admin' } as any;

    await controller.create(user, { order_id: 'o1', amount: 10 } as any);

    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'dispute.create', entityType: 'dispute', entityId: 'd1' }));
  });
});
