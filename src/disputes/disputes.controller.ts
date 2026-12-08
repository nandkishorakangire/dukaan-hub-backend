import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { BadRequestException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { DisputeStatus, Role } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AddDisputeEvidenceDto, CreateDisputeDto, UpdateDisputeDto } from './dto/dispute.dto';
import { UploadsService } from '../uploads/uploads.service';
import { DisputesService } from './disputes.service';

@ApiTags('disputes')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('finance', 'support')
@Controller('admin/disputes')
export class DisputesController {
  constructor(private readonly disputes: DisputesService, private readonly audit: AuditService, private readonly uploads: UploadsService) {}

  @Get('overdue')
  @ApiOperation({ summary: 'List overdue disputes (admin)' })
  async overdue(@CurrentUser() user: AuthenticatedUser, @Query('page') page = '1', @Query('limit') limit = '20') {
    const result = await this.disputes.listOverdue({ page: Math.max(1, Number(page) || 1), limit: Math.min(100, Math.max(1, Number(limit) || 20)) });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.read_overdue', entityType: 'dispute', details: { page, limit } as any }).catch(() => undefined);
    return result;
  }

  @Post('sla/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run dispute SLA check (admin)' })
  async slaCheck(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.disputes.runSlaCheck(user.id);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.sla.check', entityType: 'dispute', details: result as any });
    return result;
  }

  @Get()
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'List disputes (admin/seller own)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query('page') page = '1', @Query('limit') limit = '20', @Query('status') status?: DisputeStatus) {
    const result = await this.disputes.adminList({ page: Math.max(1, Number(page) || 1), limit: Math.min(100, Math.max(1, Number(limit) || 20)), status }, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.read', entityType: 'dispute', details: { page, limit, status } as any }).catch(() => undefined);
    return result;
  }

  @Get(':id')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Get dispute by id' })
  async getById(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.disputes.getById(id, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.read_detail', entityType: 'dispute', entityId: id }).catch(() => undefined);
    return result;
  }

  @Post()
  @ApiOperation({ summary: 'Create dispute record (admin)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateDisputeDto) {
    const result = await this.disputes.create(dto, user.id);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.create', entityType: 'dispute', entityId: (result as any).id, details: dto as any });
    return result;
  }

  @Post(':id/evidence')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Add dispute evidence (admin/seller if permitted)' })
  async addEvidence(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddDisputeEvidenceDto) {
    const result = await this.disputes.addEvidence(id, dto, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.evidence.add', entityType: 'dispute', entityId: id, details: { type: dto.type, title: dto.title } as any });
    return result;
  }

  @Post(':id/evidence/upload')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Upload dispute evidence file (admin/seller if permitted)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, title: { type: 'string' }, description: { type: 'string' } }, required: ['file'] } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadEvidence(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @Body() body: any) {
    if (!file) throw new BadRequestException('file is required');
    if (!file.mimetype?.startsWith('image/') && file.mimetype !== 'application/pdf') throw new BadRequestException('Only image or PDF dispute evidence files are supported');
    const uploaded = await this.uploads.save(file, { creatorId: user.id, visibility: 'private' });
    const type = uploaded.mime_type.startsWith('image/') ? 'image' : uploaded.mime_type === 'application/pdf' ? 'pdf' : 'link';
    const result = await this.disputes.addEvidence(id, { type: type as any, title: body?.title || uploaded.original_name, content: body?.description, asset_id: uploaded.id || undefined, url: uploaded.url ?? undefined }, user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.evidence.upload', entityType: 'dispute', entityId: id, details: { filename: uploaded.filename, mime_type: uploaded.mime_type, size: uploaded.size } as any });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update dispute (admin)' })
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDisputeDto) {
    const result = await this.disputes.update(id, dto, user.id);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'dispute.update', entityType: 'dispute', entityId: id, details: dto as any });
    return result;
  }
}
