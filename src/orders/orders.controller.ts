import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { MarkOrdersSeenDto } from './dto/mark-orders-seen.dto';
import { UpdateOrderAddressDto } from './dto/update-order-address.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Place an order (prices and totals are calculated server-side)' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOrderDto) {
    return this.orders.create(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List my orders (or a marketplace orders when marketplace_id is supplied)' })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListOrdersQueryDto) {
    return this.orders.list(user, query);
  }

  @Get('seller')
  @ApiOperation({ summary: 'List orders across all storefronts I own' })
  seller(@CurrentUser() user: AuthenticatedUser, @Query() query: ListOrdersQueryDto) {
    return this.orders.listForSeller(user, query);
  }

  @Patch('seen')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark orders as seen by the seller (for notification badge sync)' })
  markSeen(@CurrentUser() user: AuthenticatedUser, @Body() dto: MarkOrdersSeenDto) {
    return this.orders.markSeen(user, dto.order_ids);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an order (buyer, seller or admin)' })
  byId(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.orders.getById(id, user);
  }

  @Patch(':id/address')
  @ApiOperation({ summary: 'Change the delivery address before the order ships (buyer)' })
  updateAddress(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrderAddressDto,
  ) {
    return this.orders.updateAddress(id, user, dto);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Move an order to the next status (seller/admin)' })
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    const result = await this.orders.updateStatus(id, user, dto.status);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'order.status.update',
      entityType: 'order',
      entityId: id,
      details: { status: dto.status } as any,
    });
    return result;
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an order (buyer before shipment, seller or admin)' })
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CancelOrderDto,
  ) {
    const result = await this.orders.cancel(id, user, dto.reason);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'order.cancel',
      entityType: 'order',
      entityId: id,
      details: dto.reason ? ({ reason: dto.reason } as any) : undefined,
    });
    return result;
  }
}
