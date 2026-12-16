import { ConflictException } from '@nestjs/common';
import { ServiceBookingsService } from './service-bookings.service';

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function buildService(conflicts: any[] = []) {
  const scheduled = new Date(Date.now() + 24 * 60 * 60 * 1000);
  scheduled.setHours(10, 0, 0, 0);
  const day = DAY_ORDER[(scheduled.getDay() + 6) % 7];

  const product = {
    id: '11111111-1111-4111-8111-111111111111',
    marketplace_id: '22222222-2222-4222-8222-222222222222',
    listing_type: 'service',
    is_active: true,
    duration_minutes: 60,
    price: 499,
    marketplace: { id: '22222222-2222-4222-8222-222222222222', name: 'Store', timings: [{ day, open: '09:00', close: '18:00' }] },
  };

  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    product: { findUnique: jest.fn().mockResolvedValue(product) },
    serviceBooking: {
      findMany: jest.fn().mockResolvedValue(conflicts),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(async (args: any) => ({ id: 'b1', ...args.data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue({ id: 'b1', status: 'cancelled' }),
    },
  };
  const db: any = {
    findOne: jest.fn().mockResolvedValue(product),
    transaction: jest.fn(async (cb: any) => cb(tx)),
  };
  const realtime: any = { emitServiceBookingUpdate: jest.fn() };
  const service = new ServiceBookingsService(db, {} as any, realtime);
  const user: any = { id: '33333333-3333-4333-8333-333333333333', role: 'buyer', roles: ['buyer'] };
  return { service, db, tx, realtime, scheduled, user };
}

describe('ServiceBookingsService.create (ACID)', () => {
  it('locks the product row and creates the booking inside one transaction', async () => {
    const { service, tx, scheduled, user } = buildService();

    const booking: any = await service.create(user, { product_id: '11111111-1111-4111-8111-111111111111', scheduled_at: scheduled.toISOString() } as any);

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.serviceBooking.create).toHaveBeenCalled();
    expect(booking.duration_minutes).toBe(60);
    expect(new Date(booking.ends_at).getTime()).toBe(scheduled.getTime() + 60 * 60_000);
  });

  it('rejects a conflicting slot inside the transaction without creating', async () => {
    const { service, tx, scheduled, user } = buildService([{ id: 'existing' }]);

    await expect(
      service.create(user, { product_id: '11111111-1111-4111-8111-111111111111', scheduled_at: scheduled.toISOString() } as any),
    ).rejects.toThrow(ConflictException);
    expect(tx.serviceBooking.create).not.toHaveBeenCalled();
  });

  it('applies booking status changes conditionally inside a transaction', async () => {
    const { service, db, tx, user } = buildService();
    db.findOne.mockResolvedValue({
      id: 'b1',
      buyer_id: user.id,
      marketplace_id: '22222222-2222-4222-8222-222222222222',
      status: 'pending',
      marketplace: { owner_id: 'seller-1' },
    });

    const updated: any = await service.updateStatus('b1', user, { status: 'cancelled' } as any);

    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.serviceBooking.updateMany).toHaveBeenCalledWith({
      where: { id: 'b1', status: 'pending' },
      data: { status: 'cancelled' },
    });
    expect(updated.status).toBe('cancelled');
  });
});
