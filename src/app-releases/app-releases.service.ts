import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../db/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { paginate } from '../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  CreateAppReleaseDto,
  ListAppReleasesQueryDto,
  PublicLatestReleaseQueryDto,
  UpdateAppReleaseDto,
} from './dto/app-release.dto';

type ReleaseIntent = 'submit' | 'draft';

const RELEASE_BINARY_MIMES = new Set([
  'application/vnd.android.package-archive',
  'application/x-authorware-bin',
  'application/octet-stream',
  'application/zip',
]);
const RELEASE_EXT_RE = /\.(apk|aab|zip)$/i;

function isAdmin(user?: AuthenticatedUser | null) {
  return Boolean(
    user && ((user as any).role === 'admin' || (user as any).roles?.includes?.('admin')),
  );
}

function asString(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s ? s : undefined;
}

function asInt(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

@Injectable()
export class AppReleasesService {
  private readonly logger = new Logger(AppReleasesService.name);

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

  private async resolveDownload(release: any, req?: any, opts?: { admin?: boolean }) {
    const base = this.baseUrl(req);
    if (release.file_asset_id) {
      const asset = await (this.prisma as any).mediaAsset.findUnique({
        where: { id: release.file_asset_id },
      });
      if (asset && asset.status === 'active') {
        const publicUrl = `${base}/api/v1/app-releases/${release.id}/download`;
        const adminUrl = `${base}/api/v1/admin/app-releases/${release.id}/download`;
        return {
          download_url: publicUrl,
          authorized_download_url: opts?.admin ? adminUrl : null,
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
      authorized_download_url: null,
      file_name: release.file_name || null,
      file_size: release.file_size ?? null,
      mime_type: release.mime_type || null,
      file_asset: null,
    };
  }

  private async shape(release: any, req?: any, opts?: { admin?: boolean }) {
    const download = await this.resolveDownload(release, req, opts);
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
      upload_status: release.upload_status ?? 'none',
      upload_error: release.upload_error ?? null,
      download_count: release.download_count ?? 0,
      first_downloaded_at: release.first_downloaded_at ?? null,
      metadata: release.metadata,
      created_at: release.created_at,
      updated_at: release.updated_at,
      branding_assets: Array.isArray(release.branding_assets)
        ? release.branding_assets.map((link: any) => ({
            id: link.asset?.id ?? link.asset_id,
            kind: link.asset?.kind ?? link.role ?? null,
            label: link.asset?.label ?? null,
            festival: link.asset?.festival ?? null,
            version: link.asset?.version ?? null,
            status: link.asset?.status ?? null,
            url: link.asset?.url ?? null,
          }))
        : [],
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
        include: { branding_assets: { include: { asset: true } } },
        orderBy: [{ published_at: 'desc' }, { version_code: 'desc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      (this.prisma as any).appRelease.count({ where }),
    ]);
    const data = await Promise.all(rows.map((r: any) => this.shape(r, req, { admin: true })));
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

  /** Replace the artwork linked to a release (empty array clears it). */
  async syncBrandingAssets(releaseId: string, ids: string[], user: AuthenticatedUser) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const release = await (this.prisma as any).appRelease.findUnique({
      where: { id: releaseId },
      select: { id: true },
    });
    if (!release) throw new NotFoundException('Release not found');
    const unique = [...new Set(ids)];
    const assets = unique.length
      ? await (this.prisma as any).brandingAsset.findMany({
          where: { id: { in: unique } },
          select: { id: true, kind: true },
        })
      : [];
    if (assets.length !== unique.length) {
      throw new BadRequestException('One or more branding assets were not found');
    }
    await (this.prisma as any).$transaction([
      (this.prisma as any).appReleaseBrandingAsset.deleteMany({
        where: { release_id: releaseId },
      }),
      ...(assets.length
        ? [
            (this.prisma as any).appReleaseBrandingAsset.createMany({
              data: assets.map((a: any) => ({
                release_id: releaseId,
                asset_id: a.id,
                role: a.kind,
              })),
              skipDuplicates: true,
            }),
          ]
        : []),
    ]);
    return { release_id: releaseId, branding_asset_ids: assets.map((a: any) => a.id) };
  }

  async getAdminById(id: string, req?: any) {
    const row = await (this.prisma as any).appRelease.findUnique({
      where: { id },
      include: { branding_assets: { include: { asset: true } } },
    });
    if (!row) throw new NotFoundException('Release not found');
    return this.shape(row, req, { admin: true });
  }

  private normalizeDto(dto: CreateAppReleaseDto | UpdateAppReleaseDto, userId?: string) {
    const status = (dto as any).status ?? ((dto as any).publish ? 'published' : undefined);
    const data: any = {};
    for (const [k, v] of Object.entries(dto as any)) {
      if (v === undefined) continue;
      if (k === 'publish' || k === 'intent' || k === 'branding_asset_ids') continue;
      data[k] = v;
    }
    if (status) data.status = status;
    if (status === 'published')
      data.published_at = (dto as any).published_at
        ? new Date((dto as any).published_at)
        : new Date();
    if (status === 'draft') data.published_at = null;
    if (userId && !(dto as any).created_by_id) data.created_by_id = userId;
    return data;
  }

  private intentOf(dto: any): ReleaseIntent {
    if (dto?.intent === 'draft') return 'draft';
    if (dto?.intent === 'submit') return 'submit';
    if (dto?.publish === true) return 'submit';
    const status = dto?.status;
    if (status && status !== 'draft') return 'submit';
    // Default to submit for backward-compatible/normal saves (atomic). Draft must be explicit.
    return 'submit';
  }

  private validateReleaseFile(file: Express.Multer.File) {
    const name = String(file?.originalname || '').toLowerCase();
    const mime = String(file?.mimetype || '').toLowerCase();
    const allowed = RELEASE_EXT_RE.test(name) || RELEASE_BINARY_MIMES.has(mime);
    if (!allowed) throw new BadRequestException('Only APK, AAB, or ZIP release files are allowed');
    if (!file?.buffer || !file.size) throw new BadRequestException('Uploaded file is empty');
    const maxBytes = 250 * 1024 * 1024;
    if (file.size > maxBytes) throw new BadRequestException('Release file is too large');
  }

  private async storeReleaseFile(file: Express.Multer.File, user: AuthenticatedUser) {
    this.validateReleaseFile(file);
    const stored = await this.storage.saveMedia(file, 'document', {
      creatorId: user.id,
      visibility: 'private',
    });
    return stored;
  }

  private async deleteStoredObject(
    stored: { driver: any; key: string; bucket?: string } | null | undefined,
  ) {
    if (!stored?.driver || !stored?.key) return;
    try {
      await this.storage.deleteObject(stored.driver as any, stored.key, stored.bucket);
    } catch (err) {
      this.logger.warn(
        `Failed to delete stored object ${stored.driver}:${stored.key}: ${(err as Error).message}`,
      );
    }
  }

  private async deleteAssetById(assetId?: string | null) {
    if (!assetId) return;
    try {
      const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: assetId } });
      if (!asset) return;
      await this.storage
        .deleteObject(asset.storage_driver as any, asset.storage_key, asset.storage_bucket)
        .catch(() => undefined);
      await (this.prisma as any).mediaAsset
        .update({ where: { id: assetId }, data: { status: 'deleted', url: null } })
        .catch(() => undefined);
    } catch (err) {
      this.logger.warn(`Failed to delete media asset ${assetId}: ${(err as Error).message}`);
    }
  }

  private async createMediaAssetFromStored(
    stored: any,
    user: AuthenticatedUser,
    meta: Record<string, any> = {},
  ) {
    return (this.prisma as any).mediaAsset.create({
      data: {
        owner_id: user.id,
        filename: stored.filename,
        original_name: stored.original_name,
        mime_type: stored.mime_type,
        size: stored.size,
        kind: 'document',
        visibility: 'private',
        status: 'active',
        storage_driver: stored.driver,
        storage_bucket: stored.bucket ?? '',
        storage_alias: stored.bucketAlias ?? '',
        storage_key: stored.key,
        path: stored.path,
        url: stored.url,
        metadata: { uploadedAt: new Date().toISOString(), ...meta },
      },
    });
  }

  private async resolveExistingAssetOrThrow(fileAssetId: string, user: AuthenticatedUser) {
    const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: fileAssetId } });
    if (!asset || asset.status !== 'active')
      throw new BadRequestException('file_asset_id is invalid or not active');
    const isOwner = asset.owner_id === user.id;
    const admin = isAdmin(user);
    if (!isOwner && !admin)
      throw new ForbiddenException('You do not have access to this media asset');
    return asset;
  }

  private parseVersionName(name?: string | null): number[] | null {
    const v = asString(name);
    if (!v) return null;
    const parts = v
      .trim()
      .split(/[.+\-_]/)
      .filter(Boolean);
    if (parts.length === 0 || parts.some((p) => !/^\d+$/.test(p))) return null;
    return parts.map((p) => Number(p));
  }

  private compareVersionNames(a?: string | null, b?: string | null): number | null {
    const pa = this.parseVersionName(a);
    const pb = this.parseVersionName(b);
    if (!pa || !pb) return null;
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const da = pa[i] ?? 0;
      const db = pb[i] ?? 0;
      if (da > db) return 1;
      if (da < db) return -1;
    }
    return 0;
  }

  private bumpVersionName(name?: string | null): string {
    const parts = this.parseVersionName(name);
    if (!parts || parts.length === 0) return '1.0.0';
    parts[parts.length - 1] = (parts[parts.length - 1] ?? 0) + 1;
    while (parts.length < 3) parts.push(0);
    return parts.join('.');
  }

  private wasDownloaded(row: any) {
    return Number(row?.download_count || 0) > 0 || !!row?.first_downloaded_at;
  }

  private async getVersionContext(platform?: string, track?: string, excludeId?: string) {
    if (!platform)
      return {
        rows: [] as any[],
        maxCode: 0,
        maxPublishedArchivedCode: 0,
        maxVersionName: null as string | null,
        publishedArchived: [] as any[],
      };
    const rows = await (this.prisma as any).appRelease.findMany({
      where: {
        platform,
        ...(track ? { track } : {}),
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: {
        id: true,
        version_name: true,
        version_code: true,
        status: true,
        download_count: true,
        first_downloaded_at: true,
        track: true,
        platform: true,
      },
    });
    const publishedArchived = rows.filter(
      (r: any) => r.status === 'published' || r.status === 'archived',
    );
    const maxCode = rows.reduce((m: number, r: any) => Math.max(m, Number(r.version_code || 0)), 0);
    const maxPublishedArchivedCode = publishedArchived.reduce(
      (m: number, r: any) => Math.max(m, Number(r.version_code || 0)),
      0,
    );
    let maxVersionName: string | null = null;
    for (const r of publishedArchived) {
      if (!maxVersionName || (this.compareVersionNames(r.version_name, maxVersionName) ?? 0) > 0) {
        maxVersionName = r.version_name;
      }
    }
    return { rows, maxCode, maxPublishedArchivedCode, maxVersionName, publishedArchived };
  }

  async nextVersion(user: AuthenticatedUser, query: { platform?: string; track?: string }) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const platform = asString(query.platform) || 'android';
    const track = asString(query.track) || 'production';
    const ctx = await this.getVersionContext(platform, track);
    const version_code = (ctx.maxPublishedArchivedCode || ctx.maxCode || 0) + 1;
    const version_name = ctx.maxVersionName ? this.bumpVersionName(ctx.maxVersionName) : '1.0.0';
    return {
      platform,
      track,
      version_name,
      version_code,
      max_code: ctx.maxCode,
      max_published_archived_code: ctx.maxPublishedArchivedCode,
      min_allowed_code: ctx.maxPublishedArchivedCode + 1,
      min_version_name: ctx.maxVersionName,
    };
  }

  private assertPublishable(data: any) {
    const platform = asString(data.platform);
    const versionName = asString(data.version_name);
    const versionCode = asInt(data.version_code);
    if (!platform) throw new BadRequestException('platform is required');
    if (!versionName) throw new BadRequestException('version_name is required');
    if (!Number.isInteger(versionCode) || (versionCode as number) < 0)
      throw new BadRequestException('version_code must be a non-negative integer');
    const hasDownload = !!asString(data.download_url) || !!asString(data.file_asset_id);
    // Web/PWA releases can be installed via browser prompt; external URL/file is optional.
    if (!hasDownload && platform !== 'web') {
      throw new BadRequestException('Either download_url or file_asset_id is required');
    }
  }

  private assertDraftHasMinimum(_data: any) {
    return _data;
  }

  private async assertVersionRules(data: any, intent: ReleaseIntent, existingId?: string) {
    const platform = asString(data.platform);
    const versionName = asString(data.version_name);
    const versionCode = asInt(data.version_code);
    const track = asString(data.track);

    if (!platform || !versionName || versionCode === undefined) {
      if (intent === 'draft') return;
      throw new BadRequestException('platform, version_name and version_code are required');
    }
    if (!Number.isInteger(versionCode) || versionCode < 0)
      throw new BadRequestException('version_code must be a non-negative integer');

    const ctx = await this.getVersionContext(platform, track, existingId);
    const sameNameCode = ctx.rows.filter(
      (r: any) =>
        asString(r.version_name) === versionName && Number(r.version_code) === versionCode,
    );
    const publishedArchivedSame = sameNameCode.filter(
      (r: any) => r.status === 'published' || r.status === 'archived',
    );

    // A published/archived version name+code cannot be reused. (If deleted and never downloaded, row is gone and reuse is allowed.)
    if (publishedArchivedSame.length > 0) {
      throw new BadRequestException(
        'This version name and code was already published/archived and cannot be reused',
      );
    }

    // Same name+code may exist in drafts, but can be published/archived only once.
    // On submit/publish/archive, block if any other row already uses same name+code.
    if (intent === 'submit') {
      const conflict = sameNameCode.find((r: any) => r.id !== existingId);
      if (conflict) {
        throw new BadRequestException(
          'This version name and code is already used by another release',
        );
      }
    }

    // Up-next code baseline: must be greater than max published/archived code.
    const minAllowedCode = (ctx.maxPublishedArchivedCode || 0) + 1;
    if (ctx.maxPublishedArchivedCode > 0 && versionCode < minAllowedCode) {
      throw new BadRequestException(
        `version_code must be >= ${minAllowedCode}. Previous/lower version codes are not allowed.`,
      );
    }

    // Previous/lower version name is not allowed as next (when comparable).
    if (ctx.maxVersionName) {
      const cmp = this.compareVersionNames(versionName, ctx.maxVersionName);
      if (cmp !== null && cmp < 0) {
        throw new BadRequestException(
          `version_name must be >= ${ctx.maxVersionName}. Previous/lower version names are not allowed.`,
        );
      }
      // same version name is allowed only with a greater code (covered above); explicit guard for clarity
      if (
        cmp === 0 &&
        ctx.maxPublishedArchivedCode > 0 &&
        versionCode <= ctx.maxPublishedArchivedCode
      ) {
        throw new BadRequestException(
          `For version_name ${versionName}, version_code must be greater than ${ctx.maxPublishedArchivedCode}.`,
        );
      }
    }

    // Once any user downloaded a published release, do not allow adjusting to previous dropped/orphaned version name/code.
    for (const r of ctx.rows) {
      if (!this.wasDownloaded(r)) continue;
      const sameName = asString(r.version_name) === versionName;
      const sameCode = Number(r.version_code) === Number(versionCode);
      if (sameName && sameCode && r.id !== existingId) {
        throw new BadRequestException(
          'This version was already downloaded by users and cannot be reused',
        );
      }
      if (sameCode && r.id !== existingId) {
        throw new BadRequestException(
          'This version code was already downloaded by users and cannot be reused',
        );
      }
      if (sameName && r.id !== existingId && versionCode <= Number(r.version_code || 0)) {
        throw new BadRequestException(
          `For downloaded version_name ${versionName}, version_code must be greater than ${r.version_code}.`,
        );
      }
    }

    // If editing an existing row that was downloaded, lock version name/code.
    if (existingId) {
      const existing =
        ctx.rows.find((r: any) => r.id === existingId) ||
        (await (this.prisma as any).appRelease.findUnique({
          where: { id: existingId },
          select: {
            id: true,
            version_name: true,
            version_code: true,
            download_count: true,
            first_downloaded_at: true,
            status: true,
          },
        }));
      if (existing && this.wasDownloaded(existing)) {
        if (
          asString(existing.version_name) !== versionName ||
          Number(existing.version_code) !== Number(versionCode)
        ) {
          throw new BadRequestException(
            'Downloaded releases cannot change version name or version code',
          );
        }
      }
    }
  }

  private assertUploadedFileVersionName(
    file: Express.Multer.File | undefined,
    versionName?: string,
  ) {
    if (!file) return;
    const v = asString(versionName);
    if (!v) return;
    const original = String(file.originalname || '');
    // Best-effort: if filename contains an explicit version token, it must match entered version_name.
    const matches = original.match(/\d+(?:[._-]\d+)+/g) || [];
    if (matches.length === 0) return;
    const normalizedName = v.replace(/\+/g, '.');
    const ok = matches.some(
      (m) =>
        m.replace(/[_-]/g, '.') === normalizedName ||
        original.includes(v) ||
        original.includes(normalizedName),
    );
    if (!ok) {
      throw new BadRequestException(`Uploaded file version does not match version_name (${v})`);
    }
  }

  async create(
    dto: CreateAppReleaseDto,
    user: AuthenticatedUser,
    req?: any,
    file?: Express.Multer.File,
  ) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const intent = this.intentOf(dto as any);
    const data = this.normalizeDto(dto, user.id);
    data.track = data.track ?? 'production';
    data.status = data.status ?? (intent === 'submit' ? 'published' : 'draft');
    data.is_mandatory = data.is_mandatory === true;
    data.upload_status = file
      ? 'pending'
      : asString(data.file_asset_id)
        ? 'ready'
        : asString(data.download_url)
          ? 'none'
          : 'none';
    data.upload_error = null;

    this.assertUploadedFileVersionName(file, data.version_name);
    await this.assertVersionRules(data, intent);

    if (intent === 'submit') {
      return this.createAtomic(data, user, req, file);
    }
    return this.createDraft(data, user, req, file);
  }

  private async createAtomic(
    data: any,
    user: AuthenticatedUser,
    req?: any,
    file?: Express.Multer.File,
  ) {
    // Atomic submit: no partial DB row and no orphan storage on failure.
    if (file && asString(data.file_asset_id)) {
      delete data.file_asset_id;
    }
    if (asString(data.file_asset_id)) {
      const asset = await this.resolveExistingAssetOrThrow(String(data.file_asset_id), user);
      data.file_asset_id = asset.id;
      data.file_name = data.file_name ?? asset.original_name ?? asset.filename;
      data.file_size = data.file_size ?? asset.size ?? null;
      data.mime_type = data.mime_type ?? asset.mime_type ?? null;
      data.upload_status = 'ready';
    }

    let stored: any = null;
    if (file) {
      stored = await this.storeReleaseFile(file, user); // external side effect; if this fails nothing in DB
      data.file_name = stored.original_name || stored.filename;
      data.file_size = stored.size;
      data.mime_type = stored.mime_type;
      data.upload_status = 'ready';
      data.upload_error = null;
    }

    this.assertPublishable({
      ...data,
      file_asset_id: data.file_asset_id || (stored ? 'pending' : undefined),
    });
    if (data.status === 'published' && !data.published_at) data.published_at = new Date();
    if (data.status === 'archived') data.published_at = data.published_at || null;

    try {
      const row = await (this.prisma as any).$transaction(async (tx: any) => {
        let assetId = asString(data.file_asset_id) || null;
        if (stored) {
          const asset = await tx.mediaAsset.create({
            data: {
              owner_id: user.id,
              filename: stored.filename,
              original_name: stored.original_name,
              mime_type: stored.mime_type,
              size: stored.size,
              kind: 'document',
              visibility: 'private',
              status: 'active',
              storage_driver: stored.driver,
              storage_bucket: stored.bucket ?? '',
              storage_alias: stored.bucketAlias ?? '',
              storage_key: stored.key,
              path: stored.path,
              url: stored.url,
              metadata: {
                uploadedAt: new Date().toISOString(),
                purpose: 'app_release',
                linked: true,
              },
            },
          });
          assetId = asset.id;
        }
        return tx.appRelease.create({
          data: {
            ...data,
            file_asset_id: assetId,
            upload_status:
              assetId || asString(data.download_url)
                ? assetId
                  ? 'ready'
                  : (data.upload_status ?? 'none')
                : 'none',
            upload_error: null,
          },
        });
      });

      await this.audit.log({
        actorId: user.id,
        actorName: user.name,
        actorType: (user as any).role,
        action: 'app_release.create',
        entityType: 'app_release',
        entityId: row.id,
        details: {
          platform: row.platform,
          version_code: row.version_code,
          status: row.status,
          intent: 'submit',
        },
      } as any);
      return this.shape(row, req);
    } catch (err) {
      // Compensation: DB rolled back, so remove uploaded object to avoid garbage.
      await this.deleteStoredObject(stored);
      throw err;
    }
  }

  private async createDraft(
    data: any,
    user: AuthenticatedUser,
    req?: any,
    file?: Express.Multer.File,
  ) {
    // Draft mode: save row even on failure/partial data. No orphan files.
    this.assertDraftHasMinimum(data);
    if (data.status !== 'draft') data.status = 'draft';
    data.published_at = null;

    // Step 1: commit draft row first (so it is listable even if upload fails later).
    const draftRow = await (this.prisma as any).appRelease.create({
      data: {
        ...data,
        platform: data.platform ?? null,
        version_name: data.version_name ?? null,
        version_code: data.version_code ?? null,
        upload_status: file
          ? 'pending'
          : asString(data.file_asset_id)
            ? 'pending'
            : asString(data.download_url)
              ? 'none'
              : 'none',
        upload_error: null,
      },
    });

    // Handle fallback file_asset_id linking (existing upload mechanism)
    if (!file && asString(data.file_asset_id)) {
      try {
        const asset = await this.resolveExistingAssetOrThrow(String(data.file_asset_id), user);
        const updated = await (this.prisma as any).appRelease.update({
          where: { id: draftRow.id },
          data: {
            file_asset_id: asset.id,
            file_name: data.file_name ?? asset.original_name ?? asset.filename,
            file_size: data.file_size ?? asset.size ?? null,
            mime_type: data.mime_type ?? asset.mime_type ?? null,
            upload_status: 'ready',
            upload_error: null,
          },
        });
        await this.auditCreate(draftRow, user, 'draft');
        return this.shape(updated, req);
      } catch (err) {
        const updated = await (this.prisma as any).appRelease
          .update({
            where: { id: draftRow.id },
            data: {
              upload_status: 'failed',
              upload_error: (err as Error).message || 'File link failed',
            },
          })
          .catch(() => draftRow);
        await this.auditCreate(draftRow, user, 'draft');
        return this.shape(updated, req);
      }
    }

    // Handle direct file upload in same request
    if (file) {
      let stored: any = null;
      try {
        stored = await this.storeReleaseFile(file, user);
        const updated = await (this.prisma as any).$transaction(async (tx: any) => {
          const asset = await tx.mediaAsset.create({
            data: {
              owner_id: user.id,
              filename: stored.filename,
              original_name: stored.original_name,
              mime_type: stored.mime_type,
              size: stored.size,
              kind: 'document',
              visibility: 'private',
              status: 'active',
              storage_driver: stored.driver,
              storage_bucket: stored.bucket ?? '',
              storage_alias: stored.bucketAlias ?? '',
              storage_key: stored.key,
              path: stored.path,
              url: stored.url,
              metadata: {
                uploadedAt: new Date().toISOString(),
                purpose: 'app_release',
                linked: true,
                draft: true,
              },
            },
          });
          return tx.appRelease.update({
            where: { id: draftRow.id },
            data: {
              file_asset_id: asset.id,
              file_name: stored.original_name || stored.filename,
              file_size: stored.size,
              mime_type: stored.mime_type,
              upload_status: 'ready',
              upload_error: null,
            },
          });
        });
        await this.auditCreate(draftRow, user, 'draft');
        return this.shape(updated, req);
      } catch (err) {
        // No orphan file: compensate object if it was uploaded but DB linking failed.
        await this.deleteStoredObject(stored);
        const updated = await (this.prisma as any).appRelease
          .update({
            where: { id: draftRow.id },
            data: {
              upload_status: 'failed',
              upload_error: (err as Error).message || 'Upload failed',
            },
          })
          .catch(() => draftRow);
        await this.auditCreate(draftRow, user, 'draft');
        return this.shape(updated, req);
      }
    }

    await this.auditCreate(draftRow, user, 'draft');
    return this.shape(draftRow, req);
  }

  private async auditCreate(row: any, user: AuthenticatedUser, intent: ReleaseIntent) {
    await this.audit
      .log({
        actorId: user.id,
        actorName: user.name,
        actorType: (user as any).role,
        action: 'app_release.create',
        entityType: 'app_release',
        entityId: row.id,
        details: {
          platform: row.platform,
          version_code: row.version_code,
          status: row.status,
          intent,
        },
      } as any)
      .catch(() => undefined);
  }

  async update(
    id: string,
    dto: UpdateAppReleaseDto,
    user: AuthenticatedUser,
    req?: any,
    file?: Express.Multer.File,
  ) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const existing = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    const intent = this.intentOf(dto as any);
    const data = this.normalizeDto(dto, user.id);

    const mergedForValidation = { ...existing, ...data };
    this.assertUploadedFileVersionName(file, mergedForValidation.version_name);
    // Enforce version rules on submit and on draft saves when version fields are present.
    await this.assertVersionRules(mergedForValidation, intent, id);

    if (intent === 'submit' && (dto as any).status !== 'draft' && !dto.publish) {
      return this.updateAtomic(existing, data, user, req, file, dto as any);
    }
    if ((dto as any).publish === true || (dto as any).status === 'published') {
      return this.updateAtomic(existing, data, user, req, file, dto as any);
    }
    if (file || (data.file_asset_id && data.file_asset_id !== existing.file_asset_id)) {
      if (file) return this.updateAtomic(existing, data, user, req, file, dto as any);
    }

    const nextDownloadUrl =
      data.download_url !== undefined ? data.download_url : existing.download_url;
    const nextFileAssetId =
      data.file_asset_id !== undefined ? data.file_asset_id : existing.file_asset_id;
    if (intent === 'submit') {
      const merged = {
        ...existing,
        ...data,
        file_asset_id: nextFileAssetId,
        download_url: nextDownloadUrl,
      };
      this.assertPublishable(merged);
    }
    if (data.status === 'published' && !nextDownloadUrl && !nextFileAssetId) {
      throw new BadRequestException('Either download_url or file_asset_id is required');
    }
    if (data.file_asset_id && data.file_asset_id !== existing.file_asset_id) {
      const asset = await this.resolveExistingAssetOrThrow(String(data.file_asset_id), user);
      data.file_asset_id = asset.id;
      data.file_name = data.file_name ?? asset.original_name ?? asset.filename;
      data.file_size = data.file_size ?? asset.size ?? null;
      data.mime_type = data.mime_type ?? asset.mime_type ?? null;
      data.upload_status = 'ready';
      data.upload_error = null;
    }

    const row = await (this.prisma as any).appRelease.update({ where: { id }, data });
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role,
      action: 'app_release.update',
      entityType: 'app_release',
      entityId: row.id,
      details: {
        platform: row.platform,
        version_code: row.version_code,
        status: row.status,
        intent,
      },
    } as any);
    return this.shape(row, req);
  }

  private async updateAtomic(
    existing: any,
    data: any,
    user: AuthenticatedUser,
    req?: any,
    file?: Express.Multer.File,
    rawDto?: any,
  ) {
    const intent = this.intentOf(rawDto || {});
    if (file && asString(data.file_asset_id)) delete data.file_asset_id;

    let stored: any = null;
    let newAssetId: string | null = null;
    const previousAssetId = existing.file_asset_id || null;

    if (asString(data.file_asset_id) && data.file_asset_id !== previousAssetId) {
      const asset = await this.resolveExistingAssetOrThrow(String(data.file_asset_id), user);
      data.file_asset_id = asset.id;
      data.file_name = data.file_name ?? asset.original_name ?? asset.filename;
      data.file_size = data.file_size ?? asset.size ?? null;
      data.mime_type = data.mime_type ?? asset.mime_type ?? null;
      data.upload_status = 'ready';
      data.upload_error = null;
      newAssetId = asset.id;
    }

    if (file) {
      try {
        stored = await this.storeReleaseFile(file, user); // upload first
      } catch (err) {
        if (intent === 'draft') {
          const row = await (this.prisma as any).appRelease.update({
            where: { id: existing.id },
            data: {
              ...data,
              upload_status: 'failed',
              upload_error: (err as Error).message || 'Upload failed',
            },
          });
          return this.shape(row, req);
        }
        throw err;
      }
    }

    const merged = { ...existing, ...data };
    if (stored) {
      merged.file_name = stored.original_name || stored.filename;
      merged.file_size = stored.size;
      merged.mime_type = stored.mime_type;
      merged.file_asset_id = 'pending-new';
      merged.upload_status = 'ready';
      merged.upload_error = null;
    }

    if (intent === 'submit' || merged.status === 'published' || rawDto?.publish === true) {
      if (merged.status === 'published' || rawDto?.publish === true) merged.status = 'published';
      try {
        this.assertPublishable(merged);
        await this.assertVersionRules(merged, 'submit', existing.id);
      } catch (err) {
        await this.deleteStoredObject(stored); // no partial DB/storage
        if (intent === 'draft') {
          const row = await (this.prisma as any).appRelease.update({
            where: { id: existing.id },
            data: {
              ...data,
              upload_status: stored ? 'failed' : existing.upload_status || 'none',
              upload_error: (err as Error).message,
            },
          });
          return this.shape(row, req);
        }
        throw err;
      }
    }

    try {
      const row = await (this.prisma as any).$transaction(async (tx: any) => {
        let finalAssetId = asString(data.file_asset_id) || previousAssetId;
        if (stored) {
          const asset = await tx.mediaAsset.create({
            data: {
              owner_id: user.id,
              filename: stored.filename,
              original_name: stored.original_name,
              mime_type: stored.mime_type,
              size: stored.size,
              kind: 'document',
              visibility: 'private',
              status: 'active',
              storage_driver: stored.driver,
              storage_bucket: stored.bucket ?? '',
              storage_alias: stored.bucketAlias ?? '',
              storage_key: stored.key,
              path: stored.path,
              url: stored.url,
              metadata: {
                uploadedAt: new Date().toISOString(),
                purpose: 'app_release',
                linked: true,
                replaced_asset_id: previousAssetId,
              },
            },
          });
          finalAssetId = asset.id;
          data.file_name = stored.original_name || stored.filename;
          data.file_size = stored.size;
          data.mime_type = stored.mime_type;
          data.upload_status = 'ready';
          data.upload_error = null;
        }
        if (finalAssetId) data.file_asset_id = finalAssetId;
        if (data.status === 'published' && !data.published_at) data.published_at = new Date();
        if (data.status === 'draft') data.published_at = null;
        return tx.appRelease.update({ where: { id: existing.id }, data });
      });

      if (stored && previousAssetId && previousAssetId !== row.file_asset_id) {
        await this.deleteAssetById(previousAssetId);
      }

      await this.audit.log({
        actorId: user.id,
        actorName: user.name,
        actorType: (user as any).role,
        action: 'app_release.update',
        entityType: 'app_release',
        entityId: row.id,
        details: {
          platform: row.platform,
          version_code: row.version_code,
          status: row.status,
          intent,
          fileReplaced: !!stored,
        },
      } as any);

      return this.shape(row, req);
    } catch (err) {
      await this.deleteStoredObject(stored);
      if (intent === 'draft') {
        const row = await (this.prisma as any).appRelease
          .update({
            where: { id: existing.id },
            data: {
              upload_status: stored ? 'failed' : existing.upload_status || 'none',
              upload_error: (err as Error).message || 'Update failed',
            },
          })
          .catch(() => existing);
        return this.shape(row, req);
      }
      throw err;
    }
  }

  async publish(id: string, user: AuthenticatedUser, req?: any) {
    return this.update(id, { status: 'published' as any, intent: 'submit' as any }, user, req);
  }

  async archive(id: string, user: AuthenticatedUser, req?: any) {
    return this.update(id, { status: 'archived' as any, intent: 'submit' as any }, user, req);
  }

  async remove(id: string, user: AuthenticatedUser) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const existing = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    if (this.wasDownloaded(existing)) {
      throw new BadRequestException('Downloaded releases cannot be deleted');
    }
    await (this.prisma as any).appRelease.delete({ where: { id } });
    if (existing.file_asset_id) {
      await this.deleteAssetById(existing.file_asset_id);
    }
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

  private async sendReleaseFile(row: any, _req: any, res: any) {
    if (row.file_asset_id) {
      const asset = await (this.prisma as any).mediaAsset.findUnique({
        where: { id: row.file_asset_id },
      });
      if (!asset || asset.status !== 'active')
        throw new NotFoundException('Release file not found');
      const accessUrl = await this.storage.getAccessUrl(
        asset.storage_driver as any,
        asset.storage_key,
        asset.visibility as any,
        asset.storage_bucket,
      );
      // Track download before redirect/stream.
      await (this.prisma as any).appRelease
        .update({
          where: { id: row.id },
          data: {
            download_count: { increment: 1 },
            first_downloaded_at: row.first_downloaded_at ?? new Date(),
          },
        })
        .catch(() => undefined);
      if (accessUrl) {
        return res.redirect(accessUrl);
      }
      const buffer = await this.storage.readObject(
        asset.storage_driver as any,
        asset.storage_key,
        asset.storage_bucket,
      );
      res.setHeader('Content-Type', row.mime_type || asset.mime_type || 'application/octet-stream');
      const name = row.file_name || asset.original_name || asset.filename || 'app-release';
      res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/"/g, '')}"`);
      if (row.file_size || asset.size)
        res.setHeader('Content-Length', String(row.file_size || asset.size));
      return res.send(buffer);
    }

    if (row.download_url) {
      await (this.prisma as any).appRelease
        .update({
          where: { id: row.id },
          data: {
            download_count: { increment: 1 },
            first_downloaded_at: row.first_downloaded_at ?? new Date(),
          },
        })
        .catch(() => undefined);
      return res.redirect(row.download_url);
    }

    // Web/PWA release may not have a binary/download URL; send user to app root.
    if (row.platform === 'web') {
      await (this.prisma as any).appRelease
        .update({
          where: { id: row.id },
          data: {
            download_count: { increment: 1 },
            first_downloaded_at: row.first_downloaded_at ?? new Date(),
          },
        })
        .catch(() => undefined);
      return res.redirect('/');
    }

    throw new NotFoundException('Release download is not configured');
  }

  async download(id: string, req?: any, res?: any) {
    const row = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!row || row.status !== 'published') throw new NotFoundException('Release not found');
    return this.sendReleaseFile(row, req, res);
  }

  async downloadAdmin(id: string, user: AuthenticatedUser, req?: any, res?: any) {
    if (!isAdmin(user)) throw new ForbiddenException('Admin access required');
    const row = await (this.prisma as any).appRelease.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Release not found');
    return this.sendReleaseFile(row, req, res);
  }

  async checksumForAsset(assetId: string) {
    const asset = await (this.prisma as any).mediaAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new NotFoundException('Asset not found');
    try {
      const buf = await this.storage.readObject(
        asset.storage_driver as any,
        asset.storage_key,
        asset.storage_bucket,
      );
      return createHash('sha256').update(buf).digest('hex');
    } catch {
      return null;
    }
  }
}
