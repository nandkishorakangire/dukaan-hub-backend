import { PaymentsService } from './payments.service';

function build() {
  const tx = { payment: { update: jest.fn() }, order: { update: jest.fn() }, refund: { update: jest.fn() } };
  const prisma: any = {
    webhookEventLog: { create: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    refund: { findFirst: jest.fn(), update: jest.fn() },
    payment: { findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    order: { update: jest.fn() },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const orders: any = { findOrder: jest.fn(), broadcastOrder: jest.fn(), getById: jest.fn() };
  const config: any = { getOrThrow: jest.fn(() => ''), get: jest.fn(() => '') };
  const gateways: any = { webhook: jest.fn(), get: jest.fn(), find: jest.fn() };
  const svc = new PaymentsService(prisma, orders, config, gateways);
  return { svc, prisma, gateways, tx };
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
});
