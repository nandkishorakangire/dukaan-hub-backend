import { ProductsController } from './products.controller';
import { auditFieldChanges } from '../common/utils/audit-changes';

describe('auditFieldChanges', () => {
  it('builds before→after diffs only for changed dto fields', () => {
    expect(
      auditFieldChanges(
        { duration_minutes: 60, delivery_eta_minutes: 30, price: '100.00' } as any,
        { duration_minutes: 120, delivery_eta_minutes: 30, price: 120 } as any,
        ['duration_minutes', 'delivery_eta_minutes', 'price'],
      ),
    ).toEqual({
      duration_minutes: { from: 60, to: 120 },
      price: { from: 100, to: 120 },
    });
  });
});

describe('ProductsController.update audit evidence', () => {
  it('records duration/ETA changes with from→to values for dispute investigation', async () => {
    const products: any = {
      getById: jest.fn().mockResolvedValue({ id: 'p1', duration_minutes: 60, delivery_eta_minutes: 60, price: '499.00' }),
      update: jest.fn().mockResolvedValue({ id: 'p1', duration_minutes: 120, delivery_eta_minutes: 120, price: '499.00' }),
    };
    const audit: any = { log: jest.fn().mockResolvedValue({}) };
    const controller = new ProductsController(products, audit);
    const user: any = { id: '11111111-1111-4111-8111-111111111111', name: 'Seller', role: 'seller', roles: ['seller'] };

    await controller.update('p1' as any, user, { duration_minutes: 120, delivery_eta_minutes: 120 } as any);

    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'product.update',
      entityType: 'product',
      entityId: 'p1',
      details: expect.objectContaining({
        changes: {
          duration_minutes: { from: 60, to: 120 },
          delivery_eta_minutes: { from: 60, to: 120 },
        },
      }),
    }));
  });
});
