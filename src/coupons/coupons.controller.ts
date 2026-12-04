import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CouponsService } from './coupons.service';
import { CreateCouponDto, ListCouponsQueryDto, UpdateCouponDto } from './dto/coupon.dto';

@ApiTags('coupons')
@Controller('coupons')
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List running coupons, optionally priced for a subtotal' })
  list(@Query() query: ListCouponsQueryDto) {
    return this.coupons.list(query);
  }
}

@ApiTags('coupons')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/coupons')
export class AdminCouponsController {
  constructor(
    private readonly coupons: CouponsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all coupons (admin)' })
  async list(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.coupons.listAll();
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'coupon.read', entityType: 'coupon', details: { count: Array.isArray(result) ? result.length : undefined } as any });
    return result;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a coupon by id (admin)' })
  async byId(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.coupons.getById(id);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'coupon.read_detail', entityType: 'coupon', entityId: id });
    return result;
  }

  @Post()
  @ApiOperation({ summary: 'Create a coupon (admin)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCouponDto) {
    const result = await this.coupons.create(dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'coupon.create',
      entityType: 'coupon',
      entityId: (result as any).id,
      details: dto as any,
    });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a coupon (admin)' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    const result = await this.coupons.update(id, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'coupon.update',
      entityType: 'coupon',
      entityId: id,
      details: dto as any,
    });
    return result;
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a coupon (admin)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.coupons.remove(id);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'coupon.delete',
      entityType: 'coupon',
      entityId: id,
    });
    return result;
  }
}
