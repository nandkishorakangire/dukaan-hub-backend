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
  constructor(private readonly ads: AdsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List live ads, optionally filtered by storefront' })
  list(@Query() query: ListAdsQueryDto) {
    return this.ads.listPublic(query);
  }

  @Get('mine')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ads for the signed-in seller’s storefronts (admin: all ads)' })
  mine(@CurrentUser() user: AuthenticatedUser, @Query() query: ListAdsQueryDto) {
    return this.ads.mine(user, query);
  }

  @Get('mine/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get an ad for editing, including paused or scheduled ads' })
  mineById(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.ads.mineById(user, id);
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
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAdDto) {
    return this.ads.create(user, dto);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update an ad (storefront owner or admin)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAdDto,
  ) {
    return this.ads.update(id, user, dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete an ad (storefront owner or admin)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.ads.remove(id, user);
  }
}
