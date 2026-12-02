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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { AdsService } from './ads.service';
import {
  CreateAdDto,
  ListAdsQueryDto,
  ListStoryAdsQueryDto,
  UpdateAdDto,
} from './dto/ad.dto';

@ApiTags('ads')
@Controller('ads')
export class AdsController {
  constructor(
    private readonly ads: AdsService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List live ads, optionally filtered by storefront' })
  list(@Query() query: ListAdsQueryDto) {
    return this.ads.listPublic(query);
  }

  @Get('mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ads for the signed-in seller’s storefronts (admin: all ads)' })
  async mine(@CurrentUser() user: AuthenticatedUser, @Query() query: ListAdsQueryDto) {
    const result = await this.ads.mine(user, query);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'ad.read_mine', entityType: 'ad', details: { count: Array.isArray((result as any)?.data) ? (result as any).data.length : undefined } as any });
    return result;
  }

  @Get('mine/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get an ad for editing, including paused or scheduled ads' })
  async mineById(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const result = await this.ads.mineById(user, id);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'ad.read_detail', entityType: 'ad', entityId: id } as any);
    return result;
  }

  @Public()
  @Get('stories')
  @ApiOperation({ summary: 'Startup status stories (1-5 live status ads)' })
  stories(@Query() query: ListStoryAdsQueryDto) {
    return this.ads.listStories(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get an ad by id' })
  byId(@Param('id', ParseUUIDPipe) id: string) {
    return this.ads.getPublicById(id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create an ad (storefront owner or admin)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAdDto) {
    const result = await this.ads.create(user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'ad.create',
      entityType: 'ad',
      entityId: (result as any).id,
      details: { title: dto.title } as any,
    });
    return result;
  }

  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update an ad (storefront owner or admin)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAdDto,
  ) {
    const result = await this.ads.update(id, user, dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'ad.update',
      entityType: 'ad',
      entityId: id,
      details: dto as any,
    });
    return result;
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete an ad (storefront owner or admin)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const result = await this.ads.remove(id, user);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'ad.delete',
      entityType: 'ad',
      entityId: id,
    });
    return result;
  }
}
