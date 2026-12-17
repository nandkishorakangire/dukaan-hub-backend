import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { CampaignsService } from './campaigns.service';
import { CreateCampaignEventsDto } from './dto/create-campaign-event.dto';
import { CreateCampaignLinkDto } from './dto/campaign-link.dto';

@ApiTags('campaigns')
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('events')
  @ApiOperation({ summary: 'Ingest marketing attribution events (UTM/anon)' })
  async ingest(@Body() dto: CreateCampaignEventsDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.campaigns.recordEvents(dto.events ?? [], user?.id ?? null);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('links/:code/resolve')
  @ApiOperation({ summary: 'Resolve a campaign short code to destination + UTMs' })
  resolve(@Param('code') code: string) {
    return this.campaigns.resolveLink(code);
  }

  @Roles(Role.admin)
  @Post('links')
  @ApiOperation({ summary: 'Create a campaign link (admin)' })
  createLink(@Body() dto: CreateCampaignLinkDto, @CurrentUser() user: AuthenticatedUser) {
    return this.campaigns.createLink(dto, user.id);
  }

  @Roles(Role.admin)
  @Get('links')
  @ApiOperation({ summary: 'List campaign links (admin)' })
  listLinks() {
    return this.campaigns.listLinks();
  }

  @Roles(Role.admin)
  @Get('report')
  @ApiOperation({ summary: 'Campaign attribution report (admin)' })
  report(@Query('days') days?: string) {
    const n = Number(days);
    return this.campaigns.report(Number.isFinite(n) && n > 0 ? n : 30);
  }
}
