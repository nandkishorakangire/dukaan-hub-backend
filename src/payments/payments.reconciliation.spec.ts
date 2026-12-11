import { BadRequestException } from '@nestjs/common';
import { PaymentStatus, ReconciliationMismatchStatus, RefundStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';

function build() {
  const tx = { payment: { update: jest.fn() }, order: { update: jest.fn() }, refund: { update: jest.fn(), create: jest.fn(), count: jest.fn() } };
  const prisma: any = {
    reconciliationMismatch: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), count: jest.fn(), create: jest.fn() },
    payment: { findUnique: jest.fn() },
    refund: { count: jest.fn(), create: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
  };
  const db: any = {
    findOne: jest.fn((m: string, a: any) => prisma[m].findUnique(a)),
    findMany: jest.fn((m: string, a: any) => prisma[m].findMany(a)),
    count: jest.fn((m: string, a: any) => prisma[m].count(a)),
    create: jest.fn((m: string, a: any) => prisma[m].create(a)),
    updateOne: jest.fn((m: string, a: any) => prisma[m].update(a)),
    updateMany: jest.fn((m: string, a: any) => prisma[m].updateMany(a)),
    aggregate: jest.fn((m: string, a: any) => prisma[m].aggregate(a)),
    transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const orders: any = { broadcastOrder: jest.fn() };
  const config: any = { getOrThrow: jest.fn(() => ''), get: jest.fn(() => '') };
  const gateways: any = {};
  const svc = new PaymentsService(db as any, orders, config, gateways);
  (svc as any).syncRefundPaymentStatus = jest.fn().mockResolvedValue(undefined);
  return { svc, prisma, db, tx };
}

describe('PaymentsService reconciliation suggest/auto-fix', () => {
  it('suggests manual review for critical db_paid_gateway_failed mismatch', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm1', type: 'db_paid_gateway_failed', status: ReconciliationMismatchStatus.open });
    const res = await svc.adminSuggestMismatchFix('m1');
    expect(res.safe_auto_fix).toBe(false);
    expect(res.suggestion).toBe('manual_review');
  });

  it('auto-fixes safe refunded_without_refund_record mismatch', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm2', type: 'refunded_without_refund_record', status: ReconciliationMismatchStatus.open, payment_id: 'p1' });
    prisma.payment.findUnique.mockResolvedValue({ id: 'p1', order_id: 'o1', amount: 100, currency: 'INR', provider: 'mock', status: PaymentStatus.refunded });
    prisma.refund.count.mockResolvedValue(0);
    prisma.refund.create.mockResolvedValue({ id: 'r1' });
    prisma.reconciliationMismatch.update.mockResolvedValue({ id: 'm2', status: ReconciliationMismatchStatus.auto_fixed });
    const res = await svc.adminAutoFixMismatch('m2', 'admin1');
    expect(res.ok).toBe(true);
    expect(prisma.refund.create).toHaveBeenCalled();
  });

  it('refuses auto-fix for unsafe mismatch', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm3', type: 'db_paid_gateway_failed', status: ReconciliationMismatchStatus.open });
    await expect(svc.adminAutoFixMismatch('m3', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('batch auto-fixes safe mismatches and skips unsafe ones', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findMany.mockResolvedValue([{ id: 'm4', type: 'refunded_without_refund_record', status: ReconciliationMismatchStatus.open }]);
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm4', type: 'refunded_without_refund_record', status: ReconciliationMismatchStatus.open, payment_id: 'p4' });
    prisma.payment.findUnique.mockResolvedValue({ id: 'p4', order_id: 'o4', amount: 50, currency: 'INR', provider: 'mock', status: PaymentStatus.refunded });
    prisma.refund.count.mockResolvedValue(0);
    prisma.refund.create.mockResolvedValue({ id: 'r4' });
    prisma.reconciliationMismatch.update.mockResolvedValue({ id: 'm4', status: ReconciliationMismatchStatus.auto_fixed });
    const res = await svc.adminAutoFixSafeMismatches('admin1', 10);
    expect(res.requested).toBe(1);
    expect(res.fixed).toBe(1);
    expect(res.failed).toBe(0);
  });

  it('resolves mismatch with note', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm9', status: ReconciliationMismatchStatus.open });
    prisma.reconciliationMismatch.update.mockResolvedValue({ id: 'm9', status: ReconciliationMismatchStatus.resolved, resolution_note: 'checked' });
    const res = await svc.adminResolveMismatch('m9', 'admin1', { status: ReconciliationMismatchStatus.resolved, resolution_note: 'checked' } as any);
    expect(prisma.reconciliationMismatch.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm9' } }));
    expect(res.status).toBe(ReconciliationMismatchStatus.resolved);
  });

  it('suggests safe auto-fix with recommended actions for refunded_without_refund_record', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm10', type: 'refunded_without_refund_record', status: ReconciliationMismatchStatus.open });
    const res = await svc.adminSuggestMismatchFix('m10');
    expect(res.safe_auto_fix).toBe(true);
    expect(res.recommended_actions).toEqual(expect.arrayContaining(['create_recorded_refund']));
  });

  it('auto-fixes payment_paid_but_has_succeeded_refunds by syncing payment status', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm11', type: 'payment_paid_but_has_succeeded_refunds', status: ReconciliationMismatchStatus.open, payment_id: 'p11' });
    prisma.payment.findUnique.mockResolvedValue({ id: 'p11' });
    prisma.reconciliationMismatch.update.mockResolvedValue({ id: 'm11', status: ReconciliationMismatchStatus.auto_fixed });
    const res = await svc.adminAutoFixMismatch('m11', 'admin1');
    expect(res).toEqual({ ok: true, action: 'sync_payment_status' });
    expect((svc as any).syncRefundPaymentStatus).toHaveBeenCalledWith('p11');
  });

  it('auto-resolves stale refunded_without_refund_record when refund record exists', async () => {
    const { svc, prisma } = build();
    prisma.reconciliationMismatch.findUnique.mockResolvedValue({ id: 'm12', type: 'refunded_without_refund_record', status: ReconciliationMismatchStatus.open, payment_id: 'p12' });
    prisma.refund.count.mockResolvedValue(1);
    prisma.reconciliationMismatch.update.mockResolvedValue({ id: 'm12', status: ReconciliationMismatchStatus.auto_fixed });
    const res = await svc.adminAutoFixMismatch('m12', 'admin1');
    expect(res).toEqual({ ok: true, action: 'resolve_stale' });
  });
});
