import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { BrandingAssetsService } from './branding-assets.service';
import {
  BrandingAssetStatusDto,
  CreateBrandingAssetDto,
  ListBrandingAssetsQueryDto,
  RenderBrandingAssetDto,
  UpdateBrandingAssetDto,
} from './dto/branding-asset.dto';

@ApiTags('admin-branding-assets')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/branding-assets')
export class AdminBrandingAssetsController {
  constructor(private readonly service: BrandingAssetsService) {}

  @Get()
  @ApiOperation({ summary: 'List branding artwork with version history and release usage (admin)' })
  list(@Query() query: ListBrandingAssetsQueryDto) {
    return this.service.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a branding artwork with usage history (admin)' })
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Post('render')
  @ApiOperation({
    summary: 'Render an SVG source to PNG and register a new artwork version (admin)',
  })
  render(@Body() dto: RenderBrandingAssetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.render(dto, user);
  }

  @Post()
  @ApiOperation({ summary: 'Register a new artwork version (admin)' })
  create(@Body() dto: CreateBrandingAssetDto, @CurrentUser() user: AuthenticatedUser) {
    return this.service.create(dto, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update artwork metadata/status (admin)' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBrandingAssetDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.update(id, dto, user);
  }

  @Post(':id/publish')
  @ApiOperation({ summary: 'Publish artwork (archives the previous published version) (admin)' })
  publish(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.setStatus(id, BrandingAssetStatusDto.published, user);
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive artwork (admin)' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.setStatus(id, BrandingAssetStatusDto.archived, user);
  }

  @Post(':id/draft')
  @ApiOperation({ summary: 'Move artwork back to draft (admin)' })
  draft(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.setStatus(id, BrandingAssetStatusDto.draft, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete unlinked artwork (admin)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.remove(id, user);
  }
}
