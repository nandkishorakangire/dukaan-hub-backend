import { BadRequestException } from '@nestjs/common';
import { PaymentProvider, PaymentStatus, RefundStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';
import { PrismaService } from '../db/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentGatewayService } from './providers/payment-gateway.service';

function buildService() {
  const tx = {
    payment: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    order: { update: jest.fn().mockResolvedValue({}) },
    refund: { aggregate: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    payment: {
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
    },
    order: { update: jest.fn(), count: jest.fn() },
    refund: { count: jest.fn(), groupBy: jest.fn(), aggregate: jest.fn() },
    dispute: { count: jest.fn() },
    reconciliationMismatch: { findUnique: jest.fn(), update: jest.fn(), findFirst: jest.fn(), create: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  } as any;
  const db: any = {
    findOne: jest.fn((m: string, a: any) => prisma[m].findUnique(a)),
    findFirst: jest.fn((m: string, a: any) => prisma[m].findFirst(a)),
    findMany: jest.fn((m: string, a: any) => prisma[m].findMany(a)),
    count: jest.fn((m: string, a: any) => prisma[m].count(a)),
    create: jest.fn((m: string, a: any) => prisma[m].create(a)),
    updateOne: jest.fn((m: string, a: any) => prisma[m].update(a)),
    updateMany: jest.fn((m: string, a: any) => prisma[m].updateMany(a)),
    groupBy: jest.fn((m: string, a: any) => prisma[m].groupBy(a)),
    aggregate: jest.fn((m: string, a: any) => prisma[m].aggregate(a)),
    transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const service = new PaymentsService(
    db as any,
    {} as OrdersService,
    { getOrThrow: jest.fn() } as any,
    {} as PaymentGatewayService,
  );
  return { service, prisma, db, tx };
}

describe('PaymentsService.adminList', () => {
  it('returns paginated payments with refund totals', async () => {
    const { service, prisma } = buildService();
    prisma.payment.findMany.mockResolvedValue([{ id: 'p1', amount: 100, status: PaymentStatus.paid }]);
    prisma.payment.count.mockResolvedValue(1);
    prisma.refund.groupBy.mockResolvedValue([{ payment_id: 'p1', status: RefundStatus.recorded, _sum: { amount: 20 } }]);

    const result = await service.adminList({
      page: 1,
      limit: 20,
      status: PaymentStatus.paid,
      provider: PaymentProvider.razorpay,
    });

    expect((result as any).meta.total).toBe(1);
    expect((result as any).data[0].refunded_amount).toBe(20);
    expect((result as any).data[0].refundable_remaining).toBe(80);
  });
});

describe('PaymentsService.adminMarkRefunded', () => {
  it('creates a recorded refund and marks payment partially/fully refunded', async () => {
    const { service, tx } = buildService();
    tx.payment.findUnique.mockResolvedValue({ id: 'p1', order_id: 'o1', amount: 100, currency: 'INR', provider: 'mock', status: PaymentStatus.paid });
    tx.refund.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 0 } }) // counted before create
      .mockResolvedValueOnce({ _sum: { amount: 100 } }); // succeeded after create
    tx.refund.create.mockResolvedValue({ id: 'r1', status: RefundStatus.recorded, amount: 100 });

    const result = await service.adminMarkRefunded('p1', 'admin1', { reason: 'test' });

    expect(tx.refund.create).toHaveBeenCalled();
    expect(tx.payment.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { status: PaymentStatus.refunded } });
    expect(result.payment_status).toBe(PaymentStatus.refunded);
  });

  it('rejects refund for non-refundable payment', async () => {
    const { service, tx } = buildService();
    tx.payment.findUnique.mockResolvedValue({ id: 'p1', order_id: 'o1', amount: 100, status: PaymentStatus.pending });
    await expect(service.adminMarkRefunded('p1', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('PaymentsService.adminReconciliationSummary', () => {
  it('returns summary counts including partial refunds', async () => {
    const { service, prisma } = buildService();
    prisma.payment.groupBy.mockResolvedValue([{ status: 'paid', _count: { _all: 2 }, _sum: { amount: 200 } }]);
    prisma.payment.count
      .mockResolvedValueOnce(1) // refundedPayments
      .mockResolvedValueOnce(2); // partiallyRefundedPayments
    prisma.refund.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockResolvedValueOnce(2); // refundRecords, requestedRefunds, failedRefunds, processingRefunds
    prisma.dispute.count.mockResolvedValue(1);
    prisma.order.count.mockResolvedValue(1);
    prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: 150 } });
    prisma.reconciliationMismatch = { count: jest.fn().mockResolvedValue(2), findUnique: jest.fn(), update: jest.fn(), findFirst: jest.fn(), create: jest.fn(), findMany: jest.fn() };

    const result = await service.adminReconciliationSummary();

    expect(result.refundRecords).toBe(3);
    expect(result.openDisputes).toBe(1);
    expect(result.partiallyRefundedPayments).toBe(2);
    expect(result.totalRefundedAmount).toBe(150);
  });
});

describe('PaymentsService reconciliation suggest/auto-fix', () => {
  it('suggests safe auto-fix for refunded_without_refund_record', async () => {
    const { service, prisma } = buildService();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm1', type: 'refunded_without_refund_record', payment_id: 'p1' });
    const result = await service.adminSuggestMismatchFix('m1');
    expect(result.safe_auto_fix).toBe(true);
    expect(result.suggestion).toBe('create_recorded_refund');
  });

  it('marks db_paid_gateway_failed as critical manual review', async () => {
    const { service, prisma } = buildService();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm2', type: 'db_paid_gateway_failed', payment_id: 'p2' });
    const result = await service.adminSuggestMismatchFix('m2');
    expect(result.safe_auto_fix).toBe(false);
    expect(result.severity).toBe('critical');
  });
});
