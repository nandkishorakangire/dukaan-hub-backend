import { ForbiddenException } from '@nestjs/common';
import { PaymentProvider, PaymentStatus } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../db/prisma.service';
import { PaymentsService } from './payments.service';
import { PaymentGatewayService } from './providers/payment-gateway.service';

const buyer = {
  id: 'buyer-1',
  email: 'buyer@example.com',
  name: 'Buyer',
  role: 'buyer' as const,
  roles: ['buyer' as const],
};

const seller = {
  id: 'seller-1',
  email: 'seller@example.com',
  name: 'Seller',
  role: 'seller' as const,
  roles: ['seller' as const],
};

const order = {
  id: 'order-1',
  order_number: 'ORD-1',
  buyer_id: buyer.id,
  marketplace: { owner_id: seller.id },
  payment_mode: 'internal',
  payment_status: 'pending',
  status: 'pending',
  total: 100,
  currency: 'INR',
};

const localPayment = {
  id: 'pay-local',
  order_id: order.id,
  provider: PaymentProvider.mock,
  reference: 'PAY-local',
  status: PaymentStatus.pending,
  payload: null,
};

const razorpayPayment = {
  id: 'pay-razorpay',
  order_id: order.id,
  provider: PaymentProvider.razorpay,
  reference: 'PAY-razorpay',
  status: PaymentStatus.pending,
  payload: { razorpay_order_id: 'rzp_order_1' },
};

function buildService() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    payment: { update: jest.fn(), findUnique: jest.fn() },
    order: { update: jest.fn() },
    orderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    payment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    order: { update: jest.fn(), count: jest.fn() },
    savedPaymentMethod: { findFirst: jest.fn() },
  };
  const db: any = {
    findOne: jest.fn((m: string, a: any) => (prisma as any)[m].findUnique(a)),
    findFirst: jest.fn((m: string, a: any) => (prisma as any)[m].findFirst(a)),
    create: jest.fn((m: string, a: any) => (prisma as any)[m].create(a)),
    updateOne: jest.fn((m: string, a: any) => (prisma as any)[m].update(a)),
    updateMany: jest.fn((m: string, a: any) => (prisma as any)[m].updateMany?.(a)),
    count: jest.fn((m: string, a: any) => (prisma as any)[m].count?.(a)),
    transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const orders = {
    findOrder: jest.fn().mockResolvedValue(order),
    broadcastOrder: jest.fn(),
    refreshOrderNumber: jest.fn().mockResolvedValue(order),
    getById: jest.fn(),
  };
  const config = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'payments.autoConfirm') return true;
      if (key === 'payments.webhookSecret') return 'secret';
      return '';
    }),
  };
  const gateways = {
    find: jest.fn(),
    get: jest.fn(),
    webhook: jest.fn(),
    payLaterEligibility: jest.fn(),
  };

  const service = new PaymentsService(
    db as any,
    orders as unknown as OrdersService,
    config as never,
    gateways as unknown as PaymentGatewayService,
  );

  return { service, prisma, db, orders, config, gateways, tx };
}

describe('PaymentsService confirm guards', () => {
  it('does not let a buyer bypass an outstanding Razorpay attempt', async () => {
    const { service, prisma } = buildService();
    prisma.payment.findFirst
      .mockResolvedValueOnce(localPayment)
      .mockResolvedValueOnce(razorpayPayment);

    await expect(
      service.confirm(order.id, buyer, { reference: localPayment.reference }),
    ).rejects.toThrow(new ForbiddenException('Razorpay payment must be confirmed first'));
  });

  it('lets a buyer confirm the Razorpay attempt itself', async () => {
    const { service, prisma, gateways, tx } = buildService();
    const verifyConfirm = jest.fn().mockResolvedValue({ payloadPatch: { verified: true } });
    gateways.find.mockReturnValue({ verifyConfirm });
    prisma.payment.findFirst.mockResolvedValue(razorpayPayment);
    tx.order.update.mockResolvedValue({ ...order, order_number: order.order_number });

    await expect(
      service.confirm(order.id, buyer, { reference: razorpayPayment.reference }),
    ).resolves.toBeDefined();

    expect(prisma.payment.findFirst).toHaveBeenCalledTimes(1);
    expect(verifyConfirm).toHaveBeenCalledTimes(1);
  });

  it('keeps seller confirmation authoritative without the buyer guard query', async () => {
    const { service, prisma, tx } = buildService();
    prisma.payment.findFirst.mockResolvedValue(localPayment);
    tx.order.update.mockResolvedValue({ ...order, order_number: order.order_number });

    await expect(
      service.confirm(order.id, seller, { reference: localPayment.reference }),
    ).resolves.toBeDefined();

    expect(prisma.payment.findFirst).toHaveBeenCalledTimes(1);
  });
});

describe('PaymentsService webhook idempotency', () => {
  it('does not re-apply an already-paid webhook', async () => {
    const { service, prisma, db, orders } = buildService();
    const dto = { reference: localPayment.reference, status: 'paid' as const };
    const rawBody = Buffer.from(JSON.stringify(dto));
    const signature = createHmac('sha256', 'secret').update(rawBody).digest('hex');
    prisma.payment.findUnique.mockResolvedValue({ ...localPayment, status: PaymentStatus.paid });

    await expect(service.handleWebhook(rawBody, signature, dto)).resolves.toEqual({
      received: true,
    });

    expect(db.transaction).not.toHaveBeenCalled();
    expect(orders.broadcastOrder).not.toHaveBeenCalled();
  });
});
