import { ActivityController } from './activity.controller';

const user: any = { id: '11111111-1111-4111-8111-111111111111', name: 'Seller', email: 's@x.com', role: 'seller', roles: ['seller'] };

function buildDb() {
  return {
    findMany: jest.fn().mockResolvedValue([{ id: 'a1', action: 'product.create' }]),
    count: jest.fn().mockResolvedValue(1),
    $queryRawUnsafe: jest.fn(async (sql: string) => {
      if (sql.includes('GROUP BY action')) return [{ action: 'product.create', total: 7 }];
      if (sql.includes('GROUP BY entity_type')) return [{ entity_type: 'product', total: 7 }];
      if (sql.includes("status_code' = '403'") && sql.includes('ORDER BY')) {
        return [{ action: 'order.create', entity_type: 'order', entity_id: null, created_at: new Date(), path: '/api/v1/orders', status_code: '403' }];
      }
      return [{ total: 42, failures: 3, denials: 1 }];
    }),
  } as any;
}

describe('ActivityController', () => {
  it('lists only the current user activity', async () => {
    const db = buildDb();
    const controller = new ActivityController(db);
    const result: any = await controller.mine(user, '1', '20');
    expect(db.findMany).toHaveBeenCalledWith('auditLog', expect.objectContaining({ where: { actor_id: user.id } }));
    expect(result.meta.total).toBe(1);
    expect(result.data[0].action).toBe('product.create');
  });

  it('summarises usage and recent policy denials', async () => {
    const db = buildDb();
    const controller = new ActivityController(db);
    const result: any = await controller.usage(user, '30');
    expect(result).toMatchObject({ window_days: 30, total: 42, failures: 3, denials: 1 });
    expect(result.by_action[0]).toEqual({ action: 'product.create', total: 7 });
    expect(result.recent_denials[0]).toMatchObject({ action: 'order.create', path: '/api/v1/orders' });
    // Actor is always bound as a query parameter, never interpolated.
    for (const call of db.$queryRawUnsafe.mock.calls) {
      expect(call[1]).toBe(user.id);
    }
  });
});
