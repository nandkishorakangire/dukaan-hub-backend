import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UploadsService } from './uploads.service';

const HARD_LIMIT_BYTES = 50 * 1024 * 1024;

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Post()
  @ApiOperation({ summary: 'Upload a single image or PDF' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT_BYTES } }))
  upload(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.uploads.save(file, { creatorId: userId, visibility });
  }

  @Post('multiple')
  @ApiOperation({ summary: 'Upload up to 10 images or PDFs at once' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
      },
      required: ['files'],
    },
  })
  @UseInterceptors(
    FilesInterceptor('files', 10, { limits: { fileSize: HARD_LIMIT_BYTES } }),
  )
  uploadMany(
    @UploadedFiles() files: Express.Multer.File[],
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    return this.uploads.saveMany(files, { creatorId: userId, visibility });
  }

  @Post('image')
  @ApiOperation({ summary: 'Upload an image' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT_BYTES } }))
  uploadImage(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.uploads.save(file, { creatorId: userId, visibility });
  }

  @Post('video')
  @ApiOperation({ summary: 'Upload a video' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT_BYTES } }))
  uploadVideo(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.uploads.save(file, { creatorId: userId, visibility });
  }

  @Post('document')
  @ApiOperation({ summary: 'Upload a document' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT_BYTES } }))
  uploadDocument(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.uploads.save(file, { creatorId: userId, visibility });
  }

  @Post('doc')
  @ApiOperation({ summary: 'Upload a document (alias)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: HARD_LIMIT_BYTES } }))
  uploadDoc(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @Body('visibility') visibility?: 'public' | 'private',
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.uploads.save(file, { creatorId: userId, visibility });
  }

  @Post('app-release')
  @ApiOperation({ summary: 'Upload an app release binary (APK/AAB/ZIP, admin use)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 250 * 1024 * 1024 } }))
  uploadAppRelease(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
  ) {
    if (role !== 'admin') throw new ForbiddenException('Admin access required');
    if (!file) throw new BadRequestException('file is required');
    const allowed =
      /\.(apk|aab|zip)$/i.test(file.originalname || '') ||
      ['application/vnd.android.package-archive', 'application/x-authorware-bin', 'application/octet-stream', 'application/zip'].includes(file.mimetype);
    if (!allowed) throw new BadRequestException('Only APK, AAB, or ZIP release files are allowed');
    return this.uploads.save(file, { creatorId: userId, visibility: 'private' });
  }

  @Get('assets')
  @ApiOperation({ summary: 'List my media assets' })
  listAssets(
    @CurrentUser('id') userId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('kind') kind?: string,
    @Query('visibility') visibility?: string,
  ) {
    return this.uploads.listAssetsForUser(userId as string, {
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      kind,
      visibility,
    });
  }

  @Get('assets/resolve')
  @ApiOperation({ summary: 'Resolve media asset IDs to metadata/URLs (authorized)' })
  resolveAssets(
    @Query('ids') ids?: string,
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
  ) {
    const list = String(ids || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return this.uploads.resolveAssetsForUser(list, userId, role);
  }

  @Post('assets/backfill')
  @ApiOperation({ summary: 'Backfill managed media URLs into media_assets (admin)' })
  backfillAssets(
    @CurrentUser('role') role?: string,
    @Body() body?: { dryRun?: boolean; limit?: number },
  ) {
    if (role !== 'admin') throw new ForbiddenException('Admin access required');
    return this.uploads.backfillManagedMediaAssets({ dryRun: body?.dryRun, limit: body?.limit });
  }

  @Get('assets/quarantined')
  @ApiOperation({ summary: 'List quarantined media assets (admin)' })
  listQuarantined(
    @CurrentUser('role') role?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (role !== 'admin') throw new ForbiddenException('Admin access required');
    return this.uploads.listQuarantinedAssetsForAdmin(role, { page: page ? Number(page) : undefined, pageSize: pageSize ? Number(pageSize) : undefined });
  }

  @Post('assets/cleanup-orphans')
  @ApiOperation({ summary: 'Cleanup deleted/orphaned media asset objects (admin)' })
  cleanupOrphans(
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
    @Body() body?: { dryRun?: boolean; limit?: number; quarantineMissing?: boolean },
  ) {
    if (role !== 'admin') throw new ForbiddenException('Admin access required');
    return this.uploads.cleanupOrphanedMediaAssets({ dryRun: body?.dryRun, limit: body?.limit, quarantineMissing: body?.quarantineMissing, actorId: userId, actorRole: role });
  }

  @Post('assets/:id/quarantine')
  @ApiOperation({ summary: 'Quarantine a media asset (admin)' })
  quarantineAsset(
    @Param('id') id: string,
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
    @Body() body?: { reason?: string },
  ) {
    if (role !== 'admin' || !userId) throw new ForbiddenException('Admin access required');
    return this.uploads.quarantineAssetForAdmin(id, userId, role, body?.reason);
  }

  @Post('assets/:id/restore')
  @ApiOperation({ summary: 'Restore a quarantined/deleted media asset record (admin)' })
  restoreAsset(
    @Param('id') id: string,
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
  ) {
    if (role !== 'admin' || !userId) throw new ForbiddenException('Admin access required');
    return this.uploads.restoreAssetForAdmin(id, userId, role);
  }

  @Get('assets/:id')
  @ApiOperation({ summary: 'Get media asset metadata (owner/admin)' })
  getAsset(@Param('id') id: string, @CurrentUser('id') userId?: string, @CurrentUser('role') role?: string) {
    return this.uploads.getAssetForUser(id, userId, role);
  }

  @Delete('assets/:id')
  @ApiOperation({ summary: 'Soft-delete a media asset (owner/admin)' })
  deleteAsset(@Param('id') id: string, @CurrentUser('id') userId?: string, @CurrentUser('role') role?: string) {
    return this.uploads.deleteAssetForUser(id, userId, role);
  }

  @Get('assets/:id/content')
  @ApiOperation({ summary: 'Get authorized access to a media asset' })
  async getAssetContent(
    @Param('id') id: string,
    @CurrentUser('id') userId?: string,
    @CurrentUser('role') role?: string,
    @Res() res?: Response,
  ) {
    const result = await this.uploads.getAssetContentForUser(id, userId, role);
    if (result.type === 'redirect') {
      return res!.redirect(result.url);
    }
    res!.setHeader('Content-Type', result.mimeType);
    res!.setHeader('Cache-Control', result.visibility === 'private' ? 'private, no-store' : 'public, max-age=31536000, immutable');
    return res!.send(result.buffer);
  }
}
