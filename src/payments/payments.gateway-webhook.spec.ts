import { PaymentsService } from './payments.service';

function build() {
  const tx = { payment: { update: jest.fn() }, order: { update: jest.fn() }, refund: { update: jest.fn() } };
  const prisma: any = {
    webhookEventLog: { create: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    refund: { findFirst: jest.fn(), update: jest.fn() },
    payment: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    order: { update: jest.fn() },
  };
  const db: any = {
    findOne: jest.fn((m: string, a: any) => prisma[m].findUnique(a)),
    findFirst: jest.fn((m: string, a: any) => prisma[m].findFirst(a)),
    findMany: jest.fn((m: string, a: any) => prisma[m].findMany(a)),
    create: jest.fn((m: string, a: any) => prisma[m].create(a)),
    updateOne: jest.fn((m: string, a: any) => prisma[m].update(a)),
    updateMany: jest.fn((m: string, a: any) => prisma[m].updateMany(a)),
    count: jest.fn((m: string, a: any) => prisma[m].count(a)),
    transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const orders: any = { findOrder: jest.fn(), broadcastOrder: jest.fn(), getById: jest.fn() };
  const config: any = { getOrThrow: jest.fn(() => ''), get: jest.fn(() => '') };
  const gateways: any = { webhook: jest.fn(), get: jest.fn(), find: jest.fn() };
  const svc = new PaymentsService(db as any, orders, config, gateways);
  return { svc, prisma, db, gateways, tx };
}

describe('PaymentsService gateway webhook dedupe/idempotency', () => {
  it('returns received on duplicate webhook event (P2002)', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_1', event: 'payment.captured', status: 'paid', reference: 'ref1' }) });
    prisma.webhookEventLog.create.mockRejectedValue({ code: 'P2002' });
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
    expect(prisma.payment.findUnique).not.toHaveBeenCalled();
  });

  it('marks ignored and returns received when normalized event is null', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue(null) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
    expect(prisma.webhookEventLog.update).toHaveBeenCalled();
  });

  it('refund webhook updates matching refund record and syncs payment status', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_rf_1', event: 'refund.processed', refund: { providerRefundId: 'rf_1', status: 'processed' } }) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    prisma.refund.findFirst.mockResolvedValue({ id: 'r1', payment_id: 'p1', status: 'processing', metadata: {} });
    prisma.refund.update.mockResolvedValue({});
    (svc as any).syncRefundPaymentStatus = jest.fn().mockResolvedValue(undefined);
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
    expect(prisma.refund.update).toHaveBeenCalled();
    expect((svc as any).syncRefundPaymentStatus).toHaveBeenCalledWith('p1');
  });

  it('ignores refund webhook when no matching refund record exists', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_rf_2', event: 'refund.failed', refund: { providerRefundId: 'rf_missing', status: 'failed' } }) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    prisma.refund.findFirst.mockResolvedValue(null);
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
    expect(prisma.webhookEventLog.update).toHaveBeenCalled();
  });

  it('ignores webhook event with null status', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_null', event: 'unknown', status: null }) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
  });

  it('throws when payment not found for webhook event', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_nf', event: 'payment.captured', status: 'paid', reference: 'missing_ref' }) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    prisma.payment.findUnique.mockResolvedValue(null);
    await expect(svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig')).rejects.toThrow('Payment not found for webhook event');
  });

  it('processes paid webhook and applies payment event', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_paid', event: 'payment.captured', status: 'paid', reference: 'ref1', payloadPatch: { gateway: 'rzp' } }) });
    prisma.webhookEventLog.create.mockResolvedValue({});
    prisma.payment.findUnique.mockResolvedValue({ id: 'p1', reference: 'ref1' });
    (svc as any).applyPaymentEvent = jest.fn().mockResolvedValue({ received: true });
    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');
    expect(res).toEqual({ received: true });
    expect((svc as any).applyPaymentEvent).toHaveBeenCalledWith({ id: 'p1', reference: 'ref1' }, 'paid', 'payment.captured', { gateway: 'rzp' });
    expect(prisma.webhookEventLog.update).toHaveBeenCalled();
  });

  it('resumes processing when a duplicate delivery finds the first attempt stuck in received', async () => {
    const { svc, prisma, gateways } = build();
    gateways.webhook.mockReturnValue({ normalizeWebhook: jest.fn().mockResolvedValue({ eventId: 'evt_stuck', event: 'payment.captured', status: 'paid', reference: 'ref1' }) });
    prisma.webhookEventLog.create.mockRejectedValue({ code: 'P2002' });
    (prisma.webhookEventLog as any).findUnique = jest.fn().mockResolvedValue({ status: 'received' });
    prisma.payment.findUnique.mockResolvedValue({ id: 'p1', reference: 'ref1' });
    (svc as any).applyPaymentEvent = jest.fn().mockResolvedValue({ received: true });

    const res = await svc.handleGatewayWebhook('razorpay', Buffer.from('{}'), 'sig');

    expect(res).toEqual({ received: true });
    expect((svc as any).applyPaymentEvent).toHaveBeenCalledWith({ id: 'p1', reference: 'ref1' }, 'paid', 'payment.captured', undefined);
  });
});
