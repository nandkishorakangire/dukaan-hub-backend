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
import { CreatePageDto, ListPagesQueryDto, UpdatePageDto } from './dto/page.dto';
import { PagesService } from './pages.service';

@ApiTags('pages')
@Controller()
export class PagesController {
  constructor(private readonly pages: PagesService, private readonly audit: AuditService) {}

  @Public()
  @Get('marketplaces/:marketplace_id/pages')
  @ApiOperation({ summary: 'List published pages for a storefront' })
  list(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @Query() query: ListPagesQueryDto,
  ) {
    return this.pages.listForMarketplace(marketplaceId, query);
  }

  @Get('marketplaces/:marketplace_id/pages/manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all pages, including drafts (owner/admin)' })
  async manage(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListPagesQueryDto,
  ) {
    const result = await this.pages.listForOwner(marketplaceId, user, query);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'page.read_manage', entityType: 'marketplace', entityId: marketplaceId } as any);
    return result;
  }

  @Public()
  @Get('marketplaces/:marketplace_id/pages/:slug')
  @ApiOperation({ summary: 'Get a published storefront page by slug' })
  bySlug(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @Param('slug') slug: string,
  ) {
    return this.pages.getPublishedBySlug(marketplaceId, slug);
  }

  @Post('marketplaces/:marketplace_id/pages')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a storefront page (owner/admin)' })
  create(
    @Param('marketplace_id', ParseUUIDPipe) marketplaceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePageDto,
  ) {
    return this.pages.create(marketplaceId, user, dto);
  }

  @Get('pages/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a page by id, including drafts (owner/admin)' })
  async byId(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const result = await this.pages.getForOwner(id, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'page.read_detail', entityType: 'page', entityId: id } as any);
    return result;
  }

  @Patch('pages/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a page (owner/admin)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePageDto,
  ) {
    return this.pages.update(id, user, dto);
  }

  @Delete('pages/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a page (owner/admin)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.pages.remove(id, user);
  }
}
