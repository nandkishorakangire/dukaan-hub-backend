import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { AppReleasesService } from './app-releases.service';
import {
  CreateAppReleaseDto,
  ListAppReleasesQueryDto,
  PublicLatestReleaseQueryDto,
  UpdateAppReleaseDto,
} from './dto/app-release.dto';

const APP_RELEASE_UPLOAD_LIMIT = { limits: { fileSize: 250 * 1024 * 1024 } };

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
  list(
    @Query() query: ListAppReleasesQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.service.listAdmin(query, user, req);
  }

  @Get('next-version')
  @ApiOperation({ summary: 'Get next eligible app release version (admin)' })
  nextVersion(
    @Query('platform') platform: string,
    @Query('track') track: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.nextVersion(user, { platform, track } as any);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create app release (admin). Supports multipart form + file for atomic submit or draft save.',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        platform: { type: 'string', enum: ['android', 'ios'] },
        version_name: { type: 'string' },
        version_code: { type: 'integer' },
        track: { type: 'string', enum: ['internal', 'beta', 'production'] },
        status: { type: 'string', enum: ['draft', 'published', 'archived'] },
        title: { type: 'string' },
        release_notes: { type: 'string' },
        download_url: { type: 'string' },
        file_asset_id: { type: 'string' },
        checksum_sha256: { type: 'string' },
        min_supported_build: { type: 'integer' },
        is_mandatory: { type: 'boolean' },
        publish: { type: 'boolean' },
        intent: { type: 'string', enum: ['submit', 'draft'] },
        branding_asset_ids: { type: 'string', description: 'Comma-separated branding asset ids' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', APP_RELEASE_UPLOAD_LIMIT))
  async create(
    @Body() dto: CreateAppReleaseDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    const result = await this.service.create(dto, user, req, file);
    if (dto.branding_asset_ids !== undefined) {
      await this.service.syncBrandingAssets(result.id, dto.branding_asset_ids, user);
      return this.service.getAdminById(result.id, req);
    }
    return result;
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Update app release (admin). Supports multipart form + file for atomic submit or draft save.',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        version_name: { type: 'string' },
        version_code: { type: 'integer' },
        track: { type: 'string', enum: ['internal', 'beta', 'production'] },
        status: { type: 'string', enum: ['draft', 'published', 'archived'] },
        title: { type: 'string' },
        release_notes: { type: 'string' },
        download_url: { type: 'string' },
        file_asset_id: { type: 'string' },
        checksum_sha256: { type: 'string' },
        min_supported_build: { type: 'integer' },
        is_mandatory: { type: 'boolean' },
        publish: { type: 'boolean' },
        intent: { type: 'string', enum: ['submit', 'draft'] },
        branding_asset_ids: { type: 'string', description: 'Comma-separated branding asset ids' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', APP_RELEASE_UPLOAD_LIMIT))
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateAppReleaseDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    const result = await this.service.update(id, dto, user, req, file);
    if (dto.branding_asset_ids !== undefined) {
      await this.service.syncBrandingAssets(id, dto.branding_asset_ids, user);
      return this.service.getAdminById(id, req);
    }
    return result;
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

  @Get(':id/download')
  @ApiOperation({ summary: 'Download app release build (admin, includes drafts)' })
  download(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.service.downloadAdmin(id, user, req, res);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete app release (admin)' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.remove(id, user);
  }
}
