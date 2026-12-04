import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RefundStatus, Role } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CreateRefundDto, UpdateRefundDto } from './dto/refund.dto';
import { RefundsService } from './refunds.service';

@ApiTags('refunds')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('finance')
@Controller('admin/refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService, private readonly audit: AuditService) {}

  @Get('summary')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Refund summary counts' })
  async summary(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.refunds.summary(user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.read_summary', entityType: 'refund' }).catch(() => undefined);
    return result;
  }

  @Get()
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'List refunds (admin/seller own)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query('page') page = '1', @Query('limit') limit = '20', @Query('status') status?: RefundStatus) {
    const result = await this.refunds.adminList({ page: Math.max(1, Number(page) || 1), limit: Math.min(100, Math.max(1, Number(limit) || 20)), status }, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.read', entityType: 'refund', details: { page, limit, status } as any }).catch(() => undefined);
    return result;
  }

  @Get('order-context/:orderId')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Get order/payment/refund context for refund creation' })
  async orderContext(@CurrentUser() user: AuthenticatedUser, @Param('orderId', ParseUUIDPipe) orderId: string) {
    const result = await this.refunds.orderContext(orderId, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.order_context.read', entityType: 'order', entityId: orderId }).catch(() => undefined);
    return result;
  }

  @Get(':id')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Get refund by id' })
  async getById(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.refunds.getById(id, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.read_detail', entityType: 'refund', entityId: id }).catch(() => undefined);
    return result;
  }

  @Post()
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Create refund request/record' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateRefundDto) {
    const result = await this.refunds.create(dto, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.create', entityType: 'refund', entityId: (result as any).id, details: dto as any });
    return result;
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a refund request (admin)' })
  async approve(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }) {
    const result = await this.refunds.approve(id, user, body?.note);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.approve', entityType: 'refund', entityId: id, details: body as any });
    return result;
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject/cancel a refund request (admin)' })
  async reject(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { reason?: string }) {
    const result = await this.refunds.reject(id, user, body?.reason);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.reject', entityType: 'refund', entityId: id, details: body as any });
    return result;
  }

  @Post('batch/retry-failed')
  @HttpCode(200)
  @ApiOperation({ summary: 'Batch retry failed/processing provider refunds (admin)' })
  async retryFailed(@CurrentUser() user: AuthenticatedUser, @Body() body: { limit?: number }) {
    const result = await this.refunds.retryFailedProviderRefunds(user, body?.limit ?? 20);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.retry_failed_batch', entityType: 'refund', details: { requested: result.requested } as any });
    return result;
  }

  @Post(':id/retry')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retry provider refund execution (admin)' })
  async retry(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.refunds.retry(id, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.retry', entityType: 'refund', entityId: id });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update refund status/record (admin)' })
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRefundDto) {
    const result = await this.refunds.update(id, dto, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'refund.update', entityType: 'refund', entityId: id, details: { ...dto, manual_override: dto.status !== undefined, override_action: dto.status !== undefined ? 'status_update' : 'record_update' } as any });
    return result;
  }
}
