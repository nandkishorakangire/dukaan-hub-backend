import { PaymentProvider } from '@prisma/client';
import { LocalPaymentGateway } from './local-payment.gateway';
import { PaymentGatewayService } from './payment-gateway.service';
import { PayLaterPaymentGateway } from './pay-later.gateway';
import { RAZORPAY_PROVIDERS } from './razorpay-providers';
import { RazorpayPaymentGateway } from './razorpay-payment.gateway';
import { PayuPaymentGateway } from './payu-payment.gateway';

function buildService(configured: boolean) {
  const local = {
    providers: [
      PaymentProvider.mock,
      PaymentProvider.upi,
      PaymentProvider.card,
      PaymentProvider.netbanking,
      PaymentProvider.wallet,
      PaymentProvider.cod,
    ],
  } as unknown as LocalPaymentGateway;
  const payLater = { providers: [PaymentProvider.pay_later] } as unknown as PayLaterPaymentGateway;
  const payu = { providers: [PaymentProvider.payu] } as unknown as PayuPaymentGateway;
  const razorpay = {
    providers: RAZORPAY_PROVIDERS,
    isConfigured: jest.fn(() => configured),
  } as unknown as RazorpayPaymentGateway;

  return {
    local,
    razorpay,
    payu,
    service: new PaymentGatewayService(local, payLater, razorpay, payu),
  };
}

describe('PaymentGatewayService', () => {
  it('routes in-app rails through Razorpay when it is configured', () => {
    const { service, razorpay } = buildService(true);

    expect(service.get(PaymentProvider.card)).toBe(razorpay);
    expect(service.get(PaymentProvider.upi)).toBe(razorpay);
    expect(service.get(PaymentProvider.netbanking)).toBe(razorpay);
    expect(service.get(PaymentProvider.wallet)).toBe(razorpay);
  });

  it('keeps local rails when Razorpay is not configured', () => {
    const { service, local } = buildService(false);

    expect(service.get(PaymentProvider.card)).toBe(local);
    expect(service.get(PaymentProvider.upi)).toBe(local);
    expect(service.get(PaymentProvider.cod)).toBe(local);
  });

  it('does not fall back for an explicitly requested Razorpay attempt', () => {
    const { service, razorpay } = buildService(false);

    expect(service.get(PaymentProvider.razorpay)).toBe(razorpay);
  });
});
