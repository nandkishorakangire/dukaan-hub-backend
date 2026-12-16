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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
  UpdateStockDto,
} from './dto/product.dto';
import { ProductsService } from './products.service';
import { auditFieldChanges } from '../common/utils/audit-changes';

@ApiTags('products')
@Controller()
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get('marketplaces/:marketplace_id/products')
  @ApiOperation({ summary: 'List active products for a storefront' })
  list(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @Query() query: ListProductsQueryDto,
  ) {
    return this.products.listForMarketplace(marketplaceId, query);
  }

  @Get('marketplaces/:marketplace_id/products/manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all products for a storefront (owner/admin)' })
  manage(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProductsQueryDto,
  ) {
    return this.products.listAllForOwner(marketplaceId, user, query);
  }

  @Post('marketplaces/:marketplace_id/products')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a product (owner/admin)' })
  async create(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProductDto,
  ) {
    const result = await this.products.create(marketplaceId, user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'product.create',
      entityType: 'product',
      entityId: (result as any).id,
      details: { marketplaceId, name: dto.name } as any,
    });
    return result;
  }

  @Public()
  @Get('products')
  @ApiOperation({ summary: 'List active products across all storefronts' })
  global(@Query() query: ListProductsQueryDto) {
    return this.products.listGlobal(query);
  }

  @Public()
  @Get('products/nearby')
  @ApiOperation({ summary: 'Nearby products sorted by marketplace distance' })
  nearby(@Query() query: ListProductsQueryDto) {
    return this.products.listGlobal({ ...query, sort: 'distance' as any });
  }

  @Get('admin/products')
  @ApiBearerAuth()
  @Roles(Role.admin)
  @AdminScopes('all')
  @ApiOperation({ summary: 'List all products across marketplaces (admin)' })
  async adminList(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListProductsQueryDto,
    @Query('marketplace_id') marketplace_id?: string,
    @Query('active') active?: string,
  ) {
    const parsedActive = active === 'true' ? true : active === 'false' ? false : undefined;
    const result = await this.products.adminList({ ...query, marketplace_id, active: parsedActive });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'product.admin_read', entityType: 'product', details: { marketplace_id, active, page: (query as any).page, limit: (query as any).limit } as any }).catch(() => undefined);
    return result;
  }

  @Public()
  @Get('products/:id')
  @ApiOperation({ summary: 'Get a product by id' })
  byId(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.getById(id);
  }

  @Patch('products/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a product (owner/admin)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProductDto,
  ) {
    const before = await this.products.getById(id, user).catch(() => null);
    const result = await this.products.update(id, user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'product.update',
      entityType: 'product',
      entityId: id,
      details: {
        ...dto,
        changes: auditFieldChanges(before as any, dto as any, [
          'name', 'price', 'mrp', 'duration_minutes', 'delivery_eta_minutes', 'stock_quantity', 'is_active', 'listing_type',
        ]),
      } as any,
    });
    return result;
  }

  @Patch('products/:id/stock')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Set stock quantity (owner/admin)' })
  async stock(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateStockDto,
  ) {
    const result = await this.products.updateStock(id, user, dto.stock_quantity, dto.version);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'product.stock.update',
      entityType: 'product',
      entityId: id,
      details: { stock_quantity: dto.stock_quantity } as any,
    });
    return result;
  }

  @Delete('products/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a product (owner/admin)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const result = await this.products.remove(id, user);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'product.delete',
      entityType: 'product',
      entityId: id,
    });
    return result;
  }
}
