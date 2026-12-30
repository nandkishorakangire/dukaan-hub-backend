import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ROUTES } from '../common/constants/routes';
import { PaymentProvider, PaymentStatus, ReconciliationMismatchStatus, Role } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuditService } from '../audit/audit.service';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { ConfirmPaymentDto, PaymentIntentDto, PaymentWebhookDto } from './dto/payment.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('orders/:order_id/payments')
@ApiBearerAuth()
export class OrderPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('intent')
  @ApiOperation({ summary: 'Create a payment intent for an internal payment' })
  intent(
    @Param('order_id', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PaymentIntentDto,
  ) {
    return this.payments.createIntent(orderId, user, dto);
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm a payment (seller for external QR payments; buyer in auto-confirm mode)',
  })
  confirm(
    @Param('order_id', ParseUUIDPipe) orderId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmPaymentDto,
  ) {
    return this.payments.confirm(orderId, user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List payment attempts for an order' })
  list(@Param('order_id', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.payments.list(orderId, user);
  }
}

@ApiTags('payments')
@Controller('payments')
@ApiBearerAuth()
export class PayLaterController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('pay-later')
  @ApiOperation({ summary: 'Remaining pay-later credits for this month' })
  eligibility(@CurrentUser('id') userId: string) {
    return this.payments.payLaterEligibility(userId);
  }
}

@ApiTags('webhooks')
@Controller(`${ROUTES.webhooksBase.replace(/^\//, '')}/payments`)
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @Post('internal')
  @HttpCode(200)
  @ApiOperation({ summary: 'Internal payment webhook (signature-verified)' })
  @ApiHeader({
    name: 'x-dukaanhub-signature',
    required: true,
    description: 'sha256=<hmac> over raw JSON body using PAYMENT_WEBHOOK_SECRET',
  })
  webhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-dukaanhub-signature') signature: string | undefined,
    @Body() dto: PaymentWebhookDto,
  ) {
    return this.payments.handleWebhook(request.rawBody, signature, dto);
  }

  @Public()
  @Post('razorpay')
  @HttpCode(200)
  @ApiOperation({ summary: 'Razorpay webhook (signature-verified)' })
  @ApiHeader({
    name: 'x-razorpay-signature',
    required: true,
    description: 'Razorpay webhook signature verified with RAZORPAY_WEBHOOK_SECRET',
  })
  razorpayWebhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
  ) {
    return this.payments.handleGatewayWebhook(
      'razorpay',
      request.rawBody,
      signature,
      request.headers as any,
    );
  }

  @Public()
  @Post('payu')
  @HttpCode(200)
  @ApiOperation({ summary: 'PayU webhook/response (form-encoded, hash-verified)' })
  payuWebhook(@Req() request: RawBodyRequest<Request>) {
    return this.payments.handleGatewayWebhook(
      'payu',
      request.rawBody,
      undefined,
      request.headers as any,
    );
  }
}

@ApiTags('admin-webhooks')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('finance')
@Controller('admin/payments/webhook-events')
export class AdminWebhookController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List webhook event logs (admin)' })
  async listWebhookEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('provider') provider?: string,
  ) {
    const result = await this.payments.adminListWebhookEvents({
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      provider,
    });
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'payment.webhook_events.read',
        entityType: 'payment_webhook',
        details: { page, limit, provider } as any,
      })
      .catch(() => undefined);
    return result;
  }
}

@ApiTags('payments')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('finance')
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
  ) {}

  @Get('reconciliation')
  @ApiOperation({ summary: 'Reconciliation summary (admin)' })
  async reconciliation(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.payments.adminReconciliationSummary();
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'reconciliation.read_summary',
        entityType: 'reconciliation',
      })
      .catch(() => undefined);
    return result;
  }

  @Post('reconciliation/run')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run manual reconciliation (admin)' })
  async reconciliationRun(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.payments.adminReconciliationRun(user.id, 'manual');
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'reconciliation.run',
      entityType: 'reconciliation',
      details: {
        mode: 'manual',
        mismatches_created: result.mismatches_created,
        critical_mismatches_created: result.critical_mismatches_created,
        open_mismatches: result.open_mismatches,
      } as any,
    });
    return result;
  }

  @Post('reconciliation/auto-sync')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run auto-sync reconciliation (admin/scheduler)' })
  async reconciliationAutoSync(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.payments.adminReconciliationRun(user.id, 'scheduler');
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'reconciliation.auto_sync',
      entityType: 'reconciliation',
      details: { mode: 'auto_sync' } as any,
    });
    return result;
  }

  @Get('gstr8')
  @ApiOperation({ summary: 'Monthly Section 52 GSTR-8 TCS preparation report (admin)' })
  async gstr8Report(
    @CurrentUser() user: AuthenticatedUser,
    @Query('month') month?: string,
    @Query('format') format?: string,
  ) {
    const result = await this.payments.adminGstr8Report(month, format === 'csv' ? 'csv' : 'json');
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'payment.gstr8.read',
        entityType: 'payment',
        details: { month: (result as any).period, format } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Get('reconciliation/export')
  @ApiOperation({ summary: 'Export reconciliation data (admin)' })
  async reconciliationExport(
    @CurrentUser() user: AuthenticatedUser,
    @Query('format') format: 'csv' | 'json' | 'ai' | 'excel' | 'excel_html' | 'xlsx' = 'csv',
  ) {
    const fmt =
      format === 'json'
        ? 'json'
        : format === 'ai'
          ? 'ai'
          : format === 'excel_html'
            ? 'excel_html'
            : format === 'excel' || format === 'xlsx'
              ? 'xlsx'
              : 'csv';
    const result = await this.payments.adminReconciliationExport(fmt);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'reconciliation.export',
      entityType: 'reconciliation',
      details: { format: fmt } as any,
    });
    return result;
  }

  @Get('reconciliation/mismatches')
  @ApiOperation({ summary: 'List reconciliation mismatches (admin)' })
  async listMismatches(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('status') status?: ReconciliationMismatchStatus,
  ) {
    const result = await this.payments.adminListMismatches({
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      status,
    });
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'reconciliation.mismatch.read',
        entityType: 'reconciliation_mismatch',
        details: { page, limit, status } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Get('reconciliation/mismatches/:id/suggest')
  @ApiOperation({ summary: 'Suggest reconciliation mismatch fix (admin)' })
  async suggestMismatchFix(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.payments.adminSuggestMismatchFix(id);
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'reconciliation.mismatch.suggest',
        entityType: 'reconciliation_mismatch',
        entityId: id,
      })
      .catch(() => undefined);
    return result;
  }

  @Post('reconciliation/mismatches/:id/auto-fix')
  @HttpCode(200)
  @ApiOperation({ summary: 'Auto-fix safe reconciliation mismatch (admin)' })
  async autoFixMismatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.payments.adminAutoFixMismatch(id, user.id);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'reconciliation.mismatch.auto_fix',
      entityType: 'reconciliation_mismatch',
      entityId: id,
      details: result as any,
    });
    return result;
  }

  @Post('reconciliation/mismatches/:id/resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Resolve reconciliation mismatch (admin)' })
  async resolveMismatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      status: ReconciliationMismatchStatus;
      resolution_note?: string;
      notes?: string;
      action_note?: string;
      assigned_to_id?: string;
      flag?: string;
      is_hold?: boolean;
    },
  ) {
    const result = await this.payments.adminResolveMismatch(id, user.id, body);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'reconciliation.mismatch.resolve',
      entityType: 'reconciliation_mismatch',
      entityId: id,
      details: { ...body, manual_override: true, override_action: 'resolve_mismatch' } as any,
    });
    return result;
  }

  @Get()
  @ApiOperation({ summary: 'List all payments (admin)' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('status') status?: PaymentStatus,
    @Query('provider') provider?: PaymentProvider,
  ) {
    const result = await this.payments.adminList({
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      status,
      provider,
    });
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'payment.read',
        entityType: 'payment',
        details: { page, limit, status, provider } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Post(':id/refund')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record a full or partial manual refund for a payment (admin)' })
  async markRefunded(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { amount?: number; reason?: string },
  ) {
    const result = await this.payments.adminMarkRefunded(id, user.id, body);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'payment.refund.record',
      entityType: 'payment',
      entityId: id,
      details: { ...body, manual_override: true, override_action: 'record_refund' } as any,
    });
    return result;
  }
}
