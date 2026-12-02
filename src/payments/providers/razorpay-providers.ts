import { PaymentProvider } from '@prisma/client';

/**
 * Customer-facing rails processed by Razorpay. The gateway itself is not a
 * payment method, so this list stays behind the adapter/registry seam.
 */
export const RAZORPAY_PROVIDERS = [
  PaymentProvider.upi,
  PaymentProvider.card,
  PaymentProvider.netbanking,
  PaymentProvider.wallet,
  PaymentProvider.razorpay,
] as const;
