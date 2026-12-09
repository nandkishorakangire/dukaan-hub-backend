import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { paginate } from '../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { CreateAppReleaseDto, ListAppReleasesQueryDto, PublicLatestReleaseQueryDto, UpdateAppReleaseDto } from './dto/app-release.dto';

function isAdmin(user?: AuthenticatedUser | null) {
  return Boolean(user && ((user as any).role === 'admin' || (user as any).roles?.includes?.('admin')));
}

@Injectable()
export class AppReleasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private baseUrl(req?: any) {
    const proto = (req?.headers?.['x-forwarded-proto'] as string) || req?.protocol || 'https';
    const host = (req?.headers?.['x-forwarded-host'] as string) || req?.get?.('host') || '';
    return host ? `${proto}://${host}` : '';
  }

  private async resolveDownload(release: any, req?: any) {
    const base = this.baseUrl(req);
    if (release.file_asset_id) {
      const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: release.file_asset_id } });
      if (asset && asset.status === 'active') {
        const url = `${base}/api/v1/app-releases/${release.id}/download`;
        return {
          download_url: url,
          file_name: release.file_name || asset.original_name || asset.filename,
          file_size: release.file_size ?? asset.size ?? null,
          mime_type: release.mime_type || asset.mime_type || null,
          file_asset: {
            id: asset.id,
            filename: asset.filename,
            original_name: asset.original_name,
            mime_type: asset.mime_type,
            size: asset.size,
            visibility: asset.visibility,
            status: asset.status,
          },
        };
      }
    }
    return {
      download_url: release.download_url || null,
      file_name: release.file_name || null,
      file_size: release.file_size ?? null,
      mime_type: release.mime_type || null,
      file_asset: null,
    };
  }

  private async shape(release: any, req?: any) {
    const download = await this.resolveDownload(release, req);
    return {
      id: release.id,
      platform: release.platform,
      version_name: release.version_name,
      version_code: release.version_code,
      track: release.track,
      status: release.status,
      title: release.title,
      release_notes: release.release_notes,
      checksum_sha256: release.checksum_sha256,
      min_supported_build: release.min_supported_build,
      is_mandatory: release.is_mandatory,
      published_at: release.published_at,
      created_by_id: release.created_by_id,
      metadata: release.metadata,
      created_at: release.created_at,
      updated_at: release.updated_at,
      ...download,
    };
  }

  async listAdmin(query: ListAppReleasesQueryDto, user: AuthenticatedUser, req?: any) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const where: any = {
      ...(query.platform ? { platform: query.platform } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.track ? { track: query.track } : {}),
    };
    const [rows, total] = await (this.prisma as any).$transaction([
      (this.prisma as any).appRelease.findMany({
        where,
        orderBy: [{ published_at: 'desc' }, { version_code: 'desc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      (this.prisma as any).appRelease.count({ where }),
    ]);
    const data = await Promise.all(rows.map((r: any) => this.shape(r, req)));
    return paginate(data, total, query.page, query.limit);
  }

  async listPublic(query: ListAppReleasesQueryDto, req?: any) {
    const where: any = {
      status: 'published',
      ...(query.platform ? { platform: query.platform } : {}),
      ...(query.track ? { track: query.track } : { track: 'production' }),
    };
    const [rows, total] = await (this.prisma as any).$transaction([
      (this.prisma as any).appRelease.findMany({
        where,
        orderBy: [{ published_at: 'desc' }, { version_code: 'desc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      (this.prisma as any).appRelease.count({ where }),
    ]);
    const data = await Promise.all(rows.map((r: any) => this.shape(r, req)));
    return paginate(data, total, query.page, query.limit);
  }

  async latestPublic(query: PublicLatestReleaseQueryDto, req?: any) {
    const where: any = {
      status: 'published',
      ...(query.platform ? { platform: query.platform } : {}),
      ...(query.track ? { track: query.track } : { track: 'production' }),
    };
    const row = await (this.prisma as any).appRelease.findFirst({
      where,
      orderBy: [{ published_at: 'desc' }, { version_code: 'desc' }, { created_at: 'desc' }],
    });
    if (!row) throw new NotFoundException('No published release found');
    return this.shape(row, req);
  }

  async getPublicById(id: string, req?: any) {
    const row = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!row || row.status !== 'published') throw new NotFoundException('Release not found');
    return this.shape(row, req);
  }

  private normalizeDto(dto: CreateAppReleaseDto | UpdateAppReleaseDto, userId?: string) {
    const status = (dto as any).status ?? ((dto as any).publish ? 'published' : undefined);
    const data: any = {};
    for (const [k, v] of Object.entries(dto as any)) {
      if (v === undefined) continue;
      if (k === 'publish') continue;
      data[k] = v;
    }
    if (status) data.status = status;
    if (status === 'published') data.published_at = (dto as any).published_at ? new Date((dto as any).published_at) : new Date();
    if (status === 'draft') data.published_at = null;
    if (userId && !(dto as any).created_by_id) data.created_by_id = userId;
    return data;
  }

  async create(dto: CreateAppReleaseDto, user: AuthenticatedUser, req?: any) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    if (!dto.download_url && !dto.file_asset_id) {
      throw new BadRequestException('Either download_url or file_asset_id is required');
    }
    const data = this.normalizeDto(dto, user.id);
    if (data.status === 'published' && !data.published_at) data.published_at = new Date();
    const row = await (this.prisma as any).appRelease.create({ data });
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      action: 'app_release.create',
      entityType: 'app_release',
      entityId: row.id,
      details: { platform: row.platform, version_code: row.version_code, status: row.status },
    } as any);
    return this.shape(row, req);
  }

  async update(id: string, dto: UpdateAppReleaseDto, user: AuthenticatedUser, req?: any) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const existing = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    const data = this.normalizeDto(dto, user.id);
    const nextDownloadUrl = data.download_url !== undefined ? data.download_url : existing.download_url;
    const nextFileAssetId = data.file_asset_id !== undefined ? data.file_asset_id : existing.file_asset_id;
    if (!nextDownloadUrl && !nextFileAssetId) {
      throw new BadRequestException('Either download_url or file_asset_id is required');
    }
    const row = await (this.prisma as any).appRelease.update({ where: { id }, data });
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      action: 'app_release.update',
      entityType: 'app_release',
      entityId: row.id,
      details: { platform: row.platform, version_code: row.version_code, status: row.status },
    } as any);
    return this.shape(row, req);
  }

  async publish(id: string, user: AuthenticatedUser, req?: any) {
    return this.update(id, { status: 'published' as any }, user, req);
  }

  async archive(id: string, user: AuthenticatedUser, req?: any) {
    return this.update(id, { status: 'archived' as any }, user, req);
  }

  async remove(id: string, user: AuthenticatedUser) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const existing = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    await (this.prisma as any).appRelease.delete({ where: { id } });
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      action: 'app_release.delete',
      entityType: 'app_release',
      entityId: id,
      details: { platform: existing.platform, version_code: existing.version_code },
    } as any);
    return { success: true };
  }

  async download(id: string, req?: any, res?: any) {
    const row = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!row || row.status !== 'published') throw new NotFoundException('Release not found');

    if (row.file_asset_id) {
      const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: row.file_asset_id } });
      if (!asset || asset.status !== 'active') throw new NotFoundException('Release file not found');
      const accessUrl = await this.storage.getAccessUrl(asset.storage_driver as any, asset.storage_key, asset.visibility as any);
      if (accessUrl) {
        return res.redirect(accessUrl);
      }
      const buffer = await this.storage.readObject(asset.storage_driver as any, asset.storage_key);
      res.setHeader('Content-Type', row.mime_type || asset.mime_type || 'application/octet-stream');
      const name = row.file_name || asset.original_name || asset.filename || 'app-release';
      res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/"/g, '')}"`);
      if (row.file_size || asset.size) res.setHeader('Content-Length', String(row.file_size || asset.size));
      return res.send(buffer);
    }

    if (row.download_url) {
      return res.redirect(row.download_url);
    }

    throw new NotFoundException('Release download is not configured');
  }

  async checksumForAsset(assetId: string) {
    const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new NotFoundException('Asset not found');
    try {
      const buf = await this.storage.readObject(asset.storage_driver as any, asset.storage_key);
      return createHash('sha256').update(buf).digest('hex');
    } catch {
      return null;
    }
  }
}
