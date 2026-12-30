import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import {
  AdminPaymentsController,
  OrderPaymentsController,
  PayLaterController,
  PaymentWebhookController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { LocalPaymentGateway } from './providers/local-payment.gateway';
import { PayLaterPaymentGateway } from './providers/pay-later.gateway';
import { PaymentGatewayService } from './providers/payment-gateway.service';
import { RazorpayPaymentGateway } from './providers/razorpay-payment.gateway';
import { PayuPaymentGateway } from './providers/payu-payment.gateway';

@Module({
  imports: [OrdersModule],
  controllers: [
    OrderPaymentsController,
    PayLaterController,
    PaymentWebhookController,
    AdminPaymentsController,
  ],
  providers: [
    PaymentsService,
    LocalPaymentGateway,
    PayLaterPaymentGateway,
    RazorpayPaymentGateway,
    PayuPaymentGateway,
    PaymentGatewayService,
  ],
  exports: [PaymentsService, PaymentGatewayService],
})
export class PaymentsModule {}
