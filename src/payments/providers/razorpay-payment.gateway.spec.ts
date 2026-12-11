import { ConfigService } from '@nestjs/config';
import { PaymentStatus, type Payment } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../../db/prisma.service';
import { RazorpayPaymentGateway } from './razorpay-payment.gateway';
import type { PaymentConfirmContext, PaymentIntentContext } from './payment-gateway.types';

const configValues: Record<string, string> = {
  'payments.razorpayWebhookSecret': 'webhook-secret',
  'payments.razorpayKeyId': 'rzp_test_id',
  'payments.razorpayKeySecret': 'key-secret',
};

const config = {
  getOrThrow: (key: string) => configValues[key] ?? '',
} as unknown as ConfigService;
const prisma = { create: jest.fn(), findFirst: jest.fn() } as any;

describe('RazorpayPaymentGateway', () => {
  const gateway = new RazorpayPaymentGateway(prisma, config);

  const signedBody = (body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    const signature = createHmac('sha256', configValues['payments.razorpayWebhookSecret'])
      .update(raw)
      .digest('hex');
    return { raw, signature };
  };

  it('normalizes captured payment webhooks', async () => {
    const { raw, signature } = signedBody({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            order_id: 'order_1',
            notes: { reference: 'PAY-1' },
          },
        },
      },
    });

    const event = await gateway.normalizeWebhook({ rawBody: raw, signature });

    expect(event).toMatchObject({
      status: PaymentStatus.paid,
      event: 'payment.captured',
      reference: 'PAY-1',
    });
    expect(event?.payloadPatch).toMatchObject({
      razorpay_order_id: 'order_1',
      razorpay_payment_id: 'pay_1',
    });
  });

  it('ignores events that do not change payment state', async () => {
    const { raw, signature } = signedBody({
      event: 'payment.authorized',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
    });

    const event = await gateway.normalizeWebhook({ rawBody: raw, signature });

    expect(event?.status).toBeNull();
  });

  it('normalizes provider dispute webhooks', async () => {
    const { raw, signature } = signedBody({
      event: 'payment.dispute.created',
      payload: {
        payment: { entity: { id: 'pay_1', notes: { reference: 'PAY-1' } } },
        dispute: { entity: { id: 'disp_1', payment_id: 'pay_1', amount: 50000, currency: 'INR', reason: 'fraud', respond_by: 1765000000 } },
      },
    });
    const event = await gateway.normalizeWebhook({ rawBody: raw, signature });
    expect(event?.dispute).toMatchObject({ providerDisputeId: 'disp_1', providerPaymentId: 'pay_1', status: 'open', amount: 500, currency: 'INR', reason: 'fraud' });
    expect(event?.payloadPatch).toMatchObject({ razorpay_payment_id: 'pay_1' });
  });

  it('rejects an invalid checkout signature', async () => {
    const payment = {
      provider: 'razorpay',
      payload: { razorpay_order_id: 'order_1' },
    } as unknown as Payment;
    const context = {
      payment,
      dto: {
        reference: 'PAY-1',
        razorpay_order_id: 'order_1',
        razorpay_payment_id: 'pay_1',
        razorpay_signature: '00'.repeat(32),
      },
    } as unknown as PaymentConfirmContext;

    await expect(gateway.verifyConfirm(context)).rejects.toThrow(
      'Invalid Razorpay payment signature',
    );
  });

  it('creates a gateway order and returns checkout details in paise', async () => {
    const paymentCreate = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'payment-1',
      ...data,
    }));
    const gatewayWithDb = new RazorpayPaymentGateway(
      { create: paymentCreate, findFirst: jest.fn() } as any,
      config,
    );
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'rzp_order_1', amount: 12_500, currency: 'INR' }),
    } as unknown as Response);
    const context = {
      order: {
        id: 'order-1',
        order_number: 'ORD-1',
        total: 125,
        currency: 'INR',
      },
      user: { id: 'buyer-1' },
      provider: 'card',
      savedMethod: null,
      dto: {},
    } as unknown as PaymentIntentContext;

    try {
      const outcome = await gatewayWithDb.createIntent(context);

      expect(outcome.razorpay).toEqual({
        key_id: configValues['payments.razorpayKeyId'],
        order_id: 'rzp_order_1',
        amount: 12_500,
        currency: 'INR',
      });
      expect(outcome.amount).toBe(125);
      expect(paymentCreate).toHaveBeenCalledTimes(1);
      expect((paymentCreate.mock.calls[0] as any)[0]).toBe('payment');
      expect((paymentCreate.mock.calls[0] as any)[1].data).toMatchObject({
        provider: 'card',
        payload: {
          gateway: 'razorpay',
          provider: 'card',
          selected_provider: 'card',
        },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
