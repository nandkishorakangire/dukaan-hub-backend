jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }), { virtual: true });

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PaymentStatus, RefundStatus, Role } from '@prisma/client';
import { RefundsService } from './refunds.service';
import { PrismaService } from '../db/prisma.service';

function build() {
  const tx = {
    payment: { findUnique: jest.fn(), update: jest.fn() },
    refund: { findMany: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    order: { update: jest.fn() },
  };
  const prisma = {
    refund: { findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    order: { findUnique: jest.fn(), update: jest.fn() },
    payment: { findUnique: jest.fn(), update: jest.fn() },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as any;
  const db: any = {
    findOne: jest.fn((m: string, a: any) => (prisma as any)[m].findUnique(a)),
    findMany: jest.fn((m: string, a: any) => (prisma as any)[m].findMany(a)),
    count: jest.fn((m: string, a: any) => (prisma as any)[m].count(a)),
    create: jest.fn((m: string, a: any) => (prisma as any)[m].create(a)),
    updateOne: jest.fn((m: string, a: any) => (prisma as any)[m].update(a)),
    updateMany: jest.fn((m: string, a: any) => (prisma as any)[m].updateMany(a)),
    transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const settings = { list: jest.fn().mockResolvedValue({}) } as any;
  const gateways = { get: jest.fn() } as any;
  const notifications = { createNotification: jest.fn().mockResolvedValue(null), createManyNotifications: jest.fn().mockResolvedValue({ count: 0 }), dispatch: jest.fn().mockResolvedValue({}), dispatchMany: jest.fn().mockResolvedValue({ count: 0 }) } as any;
  return { service: new RefundsService(db as any, settings, gateways, notifications), prisma, tx, db, settings, gateways, notifications };
}

const admin = { id: 'admin1', name: 'Admin', email: 'a@a.com', role: Role.admin, roles: [Role.admin] } as any;

describe('RefundsService', () => {
  it('creates a manual refund record and syncs payment status', async () => {
    const { service, tx } = build();
    tx.payment.findUnique
      .mockResolvedValueOnce({ id: 'p1', order_id: 'o1', amount: 100, currency: 'INR', provider: 'mock', status: PaymentStatus.paid, order: { marketplace: { owner_id: 's1' } } })
      .mockResolvedValueOnce({ id: 'p1', order_id: 'o1', amount: 100, status: PaymentStatus.paid });
    tx.refund.findMany
      .mockResolvedValueOnce([]) // counted before create
      .mockResolvedValueOnce([{ amount: 50, status: RefundStatus.recorded }]); // sync
    tx.refund.create.mockResolvedValue({ id: 'r1', status: RefundStatus.recorded });

    const result = await service.create({ order_id: 'o1', payment_id: 'p1', amount: 50 } as any, admin);

    expect(result.id).toBe('r1');
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { status: PaymentStatus.partially_refunded } });
  });

  it('excludes non-refundable shipping/tip/donation/platform components from refundable amount', async () => {
    const { service, tx, settings } = build();
    settings.list.mockResolvedValue({ refund_shipping_refundable: 'false', refund_tip_refundable: 'false', refund_donations_refundable: 'false', refund_platform_fee_refundable: 'false' });
    tx.payment.findUnique.mockResolvedValue({
      id: 'p1',
      order_id: 'o1',
      amount: 150,
      currency: 'INR',
      provider: 'mock',
      status: PaymentStatus.paid,
      order: { marketplace: { owner_id: 's1' }, items: [], total: 150, delivery_fee: 20, tip_amount: 10, donation_amount: 10, handling_fee: 10 },
    });
    tx.refund.findMany.mockResolvedValue([]);
    await expect(service.create({ order_id: 'o1', payment_id: 'p1', amount: 150 } as any, admin)).rejects.toThrow('non-refundable components');
  });

  it('rejects refund amount above remaining refundable amount', async () => {
    const { service, tx } = build();
    tx.payment.findUnique.mockResolvedValue({ id: 'p1', order_id: 'o1', amount: 100, currency: 'INR', provider: 'mock', status: PaymentStatus.paid, order: { marketplace: { owner_id: 's1' } } });
    tx.refund.findMany.mockResolvedValue([{ amount: 80, status: RefundStatus.recorded }]);

    await expect(service.create({ order_id: 'o1', payment_id: 'p1', amount: 30 } as any, admin)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('batch retries failed provider refunds', async () => {
    const { service, prisma } = build();
    prisma.refund.findMany.mockResolvedValueOnce([{ id: 'r1' }]); // candidates
    // retry() calls findUnique, update, tryExecuteProviderRefund (findUnique with include), then findUnique
    prisma.refund.findUnique
      .mockResolvedValueOnce({ id: 'r1', mode: 'provider', status: RefundStatus.failed, metadata: {} })
      .mockResolvedValueOnce({ id: 'r1', mode: 'provider', status: RefundStatus.approved, provider: 'cod', payment: { provider: 'cod' }, order: {}, metadata: {} })
      .mockResolvedValueOnce({ id: 'r1', status: RefundStatus.approved });
    prisma.refund.update.mockResolvedValue({ id: 'r1', status: RefundStatus.approved, mode: 'provider' });

    const result = await service.retryFailedProviderRefunds(admin, 10);
    expect(result.requested).toBe(1);
    expect(result.results[0].ok).toBe(true);
  });
});


  it('returns order context with remaining refundable amounts', async () => {
    const { service, prisma } = build();
    prisma.order.findUnique.mockResolvedValue({
      id: 'o1', order_number: 'ORD-1', status: 'pending', payment_status: 'paid', total: 100, delivery_fee: 0, tip_amount: 0, donation_amount: 0, handling_fee: 0, discount: 0,
      marketplace: { id: 'm1', name: 'M', owner_id: 's1' },
      items: [{ id: 'i1', product_id: 'p1', name: 'Item', quantity: 2, price: 50 }],
      payments: [{ id: 'pay1', reference: 'R1', provider: 'mock', status: 'paid', amount: 100, currency: 'INR', refunds: [{ id: 'r1', amount: 25, status: 'succeeded', metadata: { items: [{ order_item_id: 'i1', quantity: 1 }] }, created_at: new Date() }] }],
    });
    const res = await service.orderContext('o1', admin);
    expect(res.order.id).toBe('o1');
    expect(res.items[0].remaining_qty).toBe(1);
    expect(res.payments[0].remaining_refundable).toBe(75);
  });


  it('denies order context for non-owner seller', async () => {
    const { service, prisma } = build();
    prisma.order.findUnique.mockResolvedValue({ id: 'o1', marketplace: { owner_id: 'other-seller' }, items: [], payments: [] });
    const seller = { id: 's1', name: 'S', email: 's@s.com', role: 'seller', roles: ['seller'] } as any;
    await expect(service.orderContext('o1', seller)).rejects.toBeInstanceOf(ForbiddenException);
  });
