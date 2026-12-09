import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { AppReleasesService } from './app-releases.service';
import { CreateAppReleaseDto, ListAppReleasesQueryDto, PublicLatestReleaseQueryDto, UpdateAppReleaseDto } from './dto/app-release.dto';

@ApiTags('app-releases')
@Controller()
export class AppReleasesController {
  constructor(private readonly service: AppReleasesService) {}

  @Public()
  @Get('app-releases/latest')
  @ApiOperation({ summary: 'Get latest published app release' })
  latest(@Query() query: PublicLatestReleaseQueryDto, @Req() req: Request) {
    return this.service.latestPublic(query, req);
  }

  @Public()
  @Get('app-releases')
  @ApiOperation({ summary: 'List published app releases' })
  list(@Query() query: ListAppReleasesQueryDto, @Req() req: Request) {
    return this.service.listPublic(query, req);
  }

  @Public()
  @Get('app-releases/:id')
  @ApiOperation({ summary: 'Get a published app release by id' })
  get(@Param('id') id: string, @Req() req: Request) {
    return this.service.getPublicById(id, req);
  }

  @Public()
  @Get('app-releases/:id/download')
  @ApiOperation({ summary: 'Download a published app release' })
  download(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    return this.service.download(id, req, res);
  }
}

@ApiTags('admin-app-releases')
@ApiBearerAuth()
@Roles(Role.admin)
@Controller('admin/app-releases')
export class AdminAppReleasesController {
  constructor(private readonly service: AppReleasesService) {}

  @Get()
  @ApiOperation({ summary: 'List app releases (admin)' })
  list(@Query() query: ListAppReleasesQueryDto, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.service.listAdmin(query, user, req);
  }

  @Post()
  @ApiOperation({ summary: 'Create app release (admin)' })
  create(@Body() dto: CreateAppReleaseDto, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.service.create(dto, user, req);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update app release (admin)' })
  update(@Param('id') id: string, @Body() dto: UpdateAppReleaseDto, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.service.update(id, dto, user, req);
  }

  @Post(':id/publish')
  @ApiOperation({ summary: 'Publish app release (admin)' })
  publish(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.service.publish(id, user, req);
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive app release (admin)' })
  archive(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.service.archive(id, user, req);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete app release (admin)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.remove(id, user);
  }
}
