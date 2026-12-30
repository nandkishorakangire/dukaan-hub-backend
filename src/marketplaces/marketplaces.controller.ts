import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { MarketplacesService } from './marketplaces.service';
import { auditFieldChanges } from '../common/utils/audit-changes';
import {
  CreateMarketplaceDto,
  ListMarketplacesQueryDto,
  UpdateMarketplaceDto,
  VendorTaxProfileDto,
} from './dto/marketplace.dto';

@ApiTags('marketplaces')
@Controller('marketplaces')
export class MarketplacesController {
  constructor(
    private readonly marketplaces: MarketplacesService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List storefronts (search, category, featured, sort)' })
  list(@Query() query: ListMarketplacesQueryDto) {
    return this.marketplaces.list(query);
  }

  @Public()
  @Get('trending')
  @ApiOperation({ summary: 'Trending storefronts (optionally near a location)' })
  trending(
    @Query('limit') limit?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('radiusKm') radiusKm?: string,
  ) {
    return this.marketplaces.trending(limit ? Number(limit) : 10, {
      lat: lat !== undefined ? Number(lat) : undefined,
      lng: lng !== undefined ? Number(lng) : undefined,
      radiusKm: radiusKm !== undefined ? Number(radiusKm) : undefined,
    });
  }

  @Public()
  @Get('nearby')
  @ApiOperation({ summary: 'Nearby storefronts sorted by distance' })
  nearby(@Query() query: ListMarketplacesQueryDto) {
    return this.marketplaces.list({ ...query, sort: 'distance' as any });
  }

  @Get('mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Storefronts owned by the signed-in user' })
  mine(@CurrentUser('id') userId: string) {
    return this.marketplaces.mine(userId);
  }

  @Public()
  @Get('slug/:slug')
  @ApiOperation({ summary: 'Get a storefront by slug' })
  bySlug(@Param('slug') slug: string) {
    return this.marketplaces.getBySlug(slug);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get a storefront by id' })
  byId(@Param('id', ParseUUIDPipe) id: string) {
    return this.marketplaces.getById(id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a storefront (the account becomes a seller)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateMarketplaceDto) {
    const result = await this.marketplaces.create(user.id, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      source: 'api',
      action: 'marketplace.create',
      entityType: 'marketplace',
      entityId: (result as any).id,
      details: { name: dto.name } as any,
    });
    return result;
  }

  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a storefront (owner or admin)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMarketplaceDto,
  ) {
    const before = await this.marketplaces.getById(id).catch(() => null);
    const result = await this.marketplaces.update(id, user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      source: 'api',
      action: 'marketplace.update',
      entityType: 'marketplace',
      entityId: id,
      details: {
        // Never write the seller PAN into audit logs.
        ...Object.fromEntries(Object.entries(dto).filter(([key]) => key !== 'seller_pan')),
        changes: auditFieldChanges(before as any, dto as any, [
          'name',
          'delivery_eta_minutes',
          'is_published',
          'published',
        ]),
      } as any,
    });
    return result;
  }

  @Get(':id/vendor-tax-profile')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get masked private vendor KYC profile (owner or admin)' })
  vendorTaxProfile(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.marketplaces.getVendorTaxProfile(id, user);
  }

  @Put(':id/vendor-tax-profile')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Save private vendor KYC profile for PA split onboarding (owner or admin)',
  })
  async upsertVendorTaxProfile(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: VendorTaxProfileDto,
  ) {
    const result = await this.marketplaces.upsertVendorTaxProfile(id, user, dto);
    // Audit presence only — never PAN/bank values.
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'marketplace.vendor_tax_profile.update',
        entityType: 'vendor_tax_profile',
        entityId: id,
        details: {
          fields_present: Object.keys(dto).filter((key) => (dto as any)[key] !== undefined),
        } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Post(':id/vendor-tax-profile/verify-bank')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Penny-drop verify vendor bank account via RazorpayX (owner or admin)' })
  async verifyVendorBankAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const result = await this.marketplaces.verifyVendorBankAccount(id, user);
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'marketplace.vendor_tax_profile.verify_bank',
        entityType: 'vendor_tax_profile',
        entityId: id,
        details: { status: (result as any)?.bank_verification_status ?? null } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a storefront (owner or admin)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const result = await this.marketplaces.remove(id, user);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      source: 'api',
      action: 'marketplace.delete',
      entityType: 'marketplace',
      entityId: id,
    });
    return result;
  }
}

@ApiTags('marketplaces')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/marketplaces')
export class AdminMarketplacesController {
  constructor(
    private readonly marketplaces: MarketplacesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all marketplaces (admin)' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('search') search?: string,
    @Query('published') published?: string,
    @Query('featured') featured?: string,
  ) {
    const parseBool = (v?: string) => (v === 'true' ? true : v === 'false' ? false : undefined);
    const result = await this.marketplaces.adminList({
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      search,
      published: parseBool(published),
      featured: parseBool(featured),
    });
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: user.role,
        source: 'api',
        action: 'marketplace.admin_read',
        entityType: 'marketplace',
        details: { page, limit, search, published, featured } as any,
      })
      .catch(() => undefined);
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update/moderate a marketplace (admin)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMarketplaceDto,
  ) {
    const before = await this.marketplaces.getById(id).catch(() => null);
    const result = await this.marketplaces.update(id, user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      source: 'api',
      action: 'marketplace.update',
      entityType: 'marketplace',
      entityId: id,
      details: {
        // Never write the seller PAN into audit logs.
        ...Object.fromEntries(Object.entries(dto).filter(([key]) => key !== 'seller_pan')),
        changes: auditFieldChanges(before as any, dto as any, [
          'name',
          'delivery_eta_minutes',
          'is_published',
          'published',
        ]),
      } as any,
    });
    return result;
  }
}
