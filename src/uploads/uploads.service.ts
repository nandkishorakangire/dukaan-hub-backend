import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaKind, MediaVisibility } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';
import { StorageService, StoredFile } from '../storage/storage.service';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.android.package-archive': '.apk',
  'application/x-authorware-bin': '.aab',
  'application/octet-stream': '.bin',
  'application/zip': '.zip',
};

const MIME_KIND: Record<string, 'image' | 'video' | 'document'> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/avif': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
  'application/pdf': 'document',
  'text/plain': 'document',
  'text/csv': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.android.package-archive': 'document',
  'application/x-authorware-bin': 'document',
  'application/octet-stream': 'document',
  'application/zip': 'document',
};

function matchesMagicBytes(file: Express.Multer.File, mime: string): boolean {
  const b = file.buffer;
  if (!b || b.length < 4) return false;
  const hex = b.subarray(0, 16).toString('hex');
  const ascii4 = b.subarray(0, 4).toString('ascii');
  const ascii5 = b.subarray(0, 5).toString('ascii');
  switch (mime) {
    case 'image/jpeg':
      return hex.startsWith('ffd8ff');
    case 'image/png':
      return hex.startsWith('89504e470d0a1a0a');
    case 'image/gif':
      return ascii4 === 'GIF8';
    case 'image/webp':
      return ascii4 === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'image/avif':
      return b.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'application/pdf':
      return ascii5 === '%PDF-';
    case 'video/mp4':
    case 'video/quicktime':
      return b.length >= 8 && b.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'video/webm':
      return hex.startsWith('1a45dfa3');
    case 'text/plain':
    case 'text/csv':
      return !b.subarray(0, 512).includes(0); // naive: no NUL bytes in prefix
    case 'application/msword':
      return hex.startsWith('d0cf11e0a1b11ae1');
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return ascii4 === 'PK\x03\x04';
    case 'application/vnd.android.package-archive':
    case 'application/x-authorware-bin':
    case 'application/zip':
      return ascii4 === 'PK\x03\x04';
    case 'application/octet-stream': {
      // Allow mobile release binaries when browser sends generic octet-stream.
      const name = String(file.originalname || '').toLowerCase();
      if (/\.(apk|aab|zip|bin)$/i.test(name)) return ascii4 === 'PK\x03\x04' || true;
      return false;
    }
    default:
      return false;
  }
}

export interface UploadedFileResult extends StoredFile {
  id: string;
  kind: 'image' | 'video' | 'document';
}

@Injectable()
export class UploadsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadsService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly storage: StorageService,
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    const minutes = Number(this.config.get<number>('storage.cleanupIntervalMinutes') ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const ms = Math.max(1, minutes) * 60 * 1000;
    this.cleanupTimer = setInterval(() => {
      void this.cleanupOrphanedMediaAssets({ dryRun: false, limit: 100, quarantineMissing: false })
        .then((r) =>
          this.logger.log(
            `media cleanup: removed=${r.removedObjects} missing=${r.missingObjects} quarantined=${r.quarantined} errors=${r.errors}`,
          ),
        )
        .catch((err) => this.logger.warn(`media cleanup failed: ${err?.message || err}`));
    }, ms);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  async save(
    file: Express.Multer.File,
    meta?: { creatorId?: string; visibility?: 'public' | 'private' },
  ): Promise<UploadedFileResult> {
    if (!file) throw new BadRequestException('No file uploaded');
    if (!meta?.creatorId)
      throw new BadRequestException('Authenticated user is required for uploads');

    const extension = MIME_EXTENSIONS[file.mimetype];
    if (!extension) {
      throw new BadRequestException(
        `Unsupported file type. Allowed: ${Object.keys(MIME_EXTENSIONS).join(', ')}`,
      );
    }

    if (!matchesMagicBytes(file, file.mimetype)) {
      throw new BadRequestException('File content does not match the declared file type');
    }

    const kind = MIME_KIND[file.mimetype] ?? 'document';
    const isReleaseBinary =
      [
        'application/vnd.android.package-archive',
        'application/x-authorware-bin',
        'application/octet-stream',
        'application/zip',
      ].includes(file.mimetype) || /\.(apk|aab|zip)$/i.test(file.originalname || '');
    const configuredMaxMb = Number(this.config.get<number>('maxUploadMb') ?? 5);
    const maxMb = isReleaseBinary ? Math.max(configuredMaxMb, 250) : configuredMaxMb;
    const maxBytes = maxMb * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new PayloadTooLargeException(
        `File is too large. Maximum size is ${Math.round(maxBytes / (1024 * 1024))} MB`,
      );
    }
    const requestedVisibility = meta?.visibility;
    if (
      requestedVisibility !== undefined &&
      requestedVisibility !== 'public' &&
      requestedVisibility !== 'private'
    ) {
      throw new BadRequestException('visibility must be "public" or "private"');
    }
    const visibility = requestedVisibility ?? (kind === 'document' ? 'private' : 'public');
    const stored = await this.storage.saveMedia(file, kind, {
      creatorId: meta?.creatorId,
      visibility,
    });

    const asset = await this.db.create('mediaAsset', {
      data: {
        owner_id: meta?.creatorId as string,
        filename: stored.filename,
        original_name: stored.original_name,
        mime_type: stored.mime_type,
        size: stored.size,
        kind: kind as MediaKind,
        visibility: visibility as MediaVisibility,
        status: 'active',
        storage_driver: stored.driver,
        storage_bucket: stored.bucket ?? '',
        storage_alias: stored.bucketAlias ?? '',
        storage_key: stored.key,
        path: stored.path,
        url: stored.url,
        metadata: {
          uploadedAt: new Date().toISOString(),
          storageAlias: stored.bucketAlias ?? '',
          replicas: stored.replicas ?? [],
        },
      },
    });

    return { ...stored, id: asset.id, kind };
  }

  /**
   * Save an in-memory image (e.g. a server-rendered PNG) through the same
   * validation/storage/media-asset pipeline as a regular upload.
   */
  async saveBuffer(
    buffer: Buffer,
    file: { originalname: string; mimetype: string },
    meta?: { creatorId?: string; visibility?: 'public' | 'private' },
  ): Promise<UploadedFileResult> {
    if (!buffer?.length) throw new BadRequestException('No file content');
    const upload = {
      buffer,
      size: buffer.length,
      originalname: file.originalname,
      mimetype: file.mimetype,
    } as Express.Multer.File;
    return this.save(upload, meta);
  }

  async saveMany(
    files: Express.Multer.File[],
    meta?: { creatorId?: string; visibility?: 'public' | 'private' },
  ): Promise<UploadedFileResult[]> {
    if (!files?.length) throw new BadRequestException('No files uploaded');
    return Promise.all(files.map((file) => this.save(file, meta)));
  }

  private async getAuthorizedAsset(id: string, userId?: string, role?: string) {
    const asset = await this.db.findOne('mediaAsset', { where: { id } });
    if (!asset || asset.status !== 'active') throw new NotFoundException('Media asset not found');
    const isOwner = !!userId && asset.owner_id === userId;
    const isAdmin = role === 'admin';
    if (asset.visibility === 'private' && !isOwner && !isAdmin) {
      throw new ForbiddenException('You do not have access to this media asset');
    }
    return asset;
  }

  async getAssetForUser(id: string, userId?: string, role?: string) {
    const asset = await this.getAuthorizedAsset(id, userId, role);
    const accessUrl =
      asset.visibility === 'public'
        ? asset.url ||
          (await this.storage.getAccessUrl(
            asset.storage_driver as any,
            asset.storage_key,
            'public',
            asset.storage_bucket,
          ))
        : null;
    return { ...asset, access_url: accessUrl };
  }

  async getAssetContentForUser(id: string, userId?: string, role?: string) {
    const asset = await this.getAuthorizedAsset(id, userId, role);
    const visibility = asset.visibility as 'public' | 'private';
    const driver = asset.storage_driver as any;
    const accessUrl = await this.storage.getAccessUrl(
      driver,
      asset.storage_key,
      visibility,
      asset.storage_bucket,
    );

    if (visibility === 'private') {
      await this.audit.log({
        actorId: userId ?? null,
        actorType: role ?? (userId ? 'user' : 'system'),
        source: 'api',
        action: 'media.asset.access',
        entityType: 'media_asset',
        entityId: asset.id,
        details: {
          owner_id: asset.owner_id,
          storage_driver: asset.storage_driver,
          storage_bucket: asset.storage_bucket,
          kind: asset.kind,
          visibility,
        } as any,
      });
    }

    if (accessUrl) {
      return { type: 'redirect' as const, url: accessUrl, visibility };
    }

    if (
      driver === 'local' ||
      driver === 's3' ||
      driver === 'r2' ||
      driver === 'b2' ||
      driver === 'supabase' ||
      driver === 'gcs'
    ) {
      const buffer = await this.storage.readObject(driver, asset.storage_key, asset.storage_bucket);
      return { type: 'buffer' as const, buffer, mimeType: asset.mime_type, visibility };
    }

    if (asset.url) {
      return { type: 'redirect' as const, url: asset.url, visibility };
    }

    throw new NotFoundException('Media asset content is not available');
  }

  async listAssetsForUser(
    userId: string,
    query?: { page?: number; pageSize?: number; kind?: string; visibility?: string },
  ) {
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20));
    const where: any = { owner_id: userId, status: 'active' };
    if (query?.kind && ['image', 'video', 'document'].includes(query.kind)) where.kind = query.kind;
    if (query?.visibility && ['public', 'private'].includes(query.visibility))
      where.visibility = query.visibility;
    const [total, items] = await this.db.transaction<any[]>([
      this.db.count('mediaAsset', { where }),
      this.db.findMany('mediaAsset', {
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  async resolveAssetsForUser(ids: string[], userId?: string, role?: string) {
    const uniqueIds = Array.from(new Set((ids || []).filter(Boolean))).slice(0, 100);
    if (uniqueIds.length === 0) return { items: [] };
    const assets = await this.db.findMany('mediaAsset', {
      where: { id: { in: uniqueIds }, status: 'active' },
    });
    const isAdmin = role === 'admin';
    const items = [];
    for (const asset of assets) {
      const isOwner = !!userId && asset.owner_id === userId;
      if (asset.visibility === 'private' && !isOwner && !isAdmin) continue;
      const accessUrl =
        asset.visibility === 'public'
          ? asset.url ||
            (await this.storage.getAccessUrl(
              asset.storage_driver as any,
              asset.storage_key,
              'public',
              asset.storage_bucket,
            ))
          : null;
      items.push({ ...asset, access_url: accessUrl });
    }
    return { items };
  }

  async resolvePublicAssetUrl(assetId: string, userId?: string, role?: string): Promise<string> {
    const asset = await this.db.findOne('mediaAsset', { where: { id: assetId } });
    if (!asset || asset.status !== 'active') throw new NotFoundException('Media asset not found');
    const isOwner = !!userId && asset.owner_id === userId;
    const isAdmin = role === 'admin';
    if (!isOwner && !isAdmin)
      throw new ForbiddenException('You do not have access to this media asset');
    if (asset.visibility !== 'public') {
      throw new BadRequestException(
        'Only public media assets can be used for public display fields',
      );
    }
    return (
      asset.url ||
      (await this.storage.getAccessUrl(
        asset.storage_driver as any,
        asset.storage_key,
        'public',
        asset.storage_bucket,
      )) ||
      asset.path
    );
  }

  async resolvePreferredPublicUrl(
    assetId?: string | null,
    fallbackUrl?: string | null,
  ): Promise<string | null | undefined> {
    if (!assetId) return fallbackUrl;
    try {
      const asset = await this.db.findOne('mediaAsset', { where: { id: assetId } });
      if (!asset || asset.status !== 'active' || asset.visibility !== 'public') return fallbackUrl;
      return (
        asset.url ||
        (await this.storage.getAccessUrl(
          asset.storage_driver as any,
          asset.storage_key,
          'public',
          asset.storage_bucket,
        )) ||
        fallbackUrl ||
        asset.path
      );
    } catch {
      return fallbackUrl;
    }
  }

  async resolvePreferredPublicUrlMap(
    assetIds: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = Array.from(
      new Set(assetIds.filter((v): v is string => typeof v === 'string' && !!v)),
    );
    const out = new Map<string, string>();
    if (ids.length === 0) return out;
    const assets = await this.db.findMany('mediaAsset', {
      where: { id: { in: ids }, status: 'active', visibility: 'public' },
    });
    for (const asset of assets) {
      const url =
        asset.url ||
        (await this.storage.getAccessUrl(
          asset.storage_driver as any,
          asset.storage_key,
          'public',
          asset.storage_bucket,
        )) ||
        asset.path;
      if (url) out.set(asset.id, url);
    }
    return out;
  }

  async deleteAssetForUser(id: string, userId?: string, role?: string) {
    const asset = await this.db.findOne('mediaAsset', { where: { id } });
    if (!asset || asset.status !== 'active') throw new NotFoundException('Media asset not found');
    const isOwner = !!userId && asset.owner_id === userId;
    const isAdmin = role === 'admin';
    if (!isOwner && !isAdmin)
      throw new ForbiddenException('You do not have access to this media asset');

    const updated = await this.db.updateOne('mediaAsset', {
      where: { id },
      data: { status: 'deleted', url: null },
    });

    try {
      await this.storage.deleteObject(
        asset.storage_driver as any,
        asset.storage_key,
        asset.storage_bucket,
      );
    } catch {
      // Best-effort: DB is source of truth; orphan cleanup can retry later.
    }

    await this.audit.log({
      actorId: userId ?? null,
      actorType: role ?? (userId ? 'user' : 'system'),
      source: 'api',
      action: 'media.asset.delete',
      entityType: 'media_asset',
      entityId: asset.id,
      details: {
        owner_id: asset.owner_id,
        storage_driver: asset.storage_driver,
        kind: asset.kind,
        visibility: asset.visibility,
      } as any,
    });

    return { id: updated.id, status: updated.status };
  }

  private extractManagedStorageRef(
    url: string | null | undefined,
  ): { driver: 'local'; key: string; visibility: MediaVisibility; bucket: string } | null {
    if (!url) return null;
    const raw = String(url).trim();
    if (!raw) return null;
    const bucket = this.storage.bucketFromUrl(raw);
    let path = raw;
    try {
      if (/^https?:\/\//i.test(raw)) path = new URL(raw).pathname;
    } catch {
      return null;
    }
    path = path.replace(/\\/g, '/');
    const publicIdx = path.indexOf('/public/media/');
    if (publicIdx >= 0) {
      const key = path.slice(publicIdx + 1).replace(/^\/+/, '');
      return key ? { driver: 'local', key, visibility: 'public', bucket } : null;
    }
    const privateIdx = path.indexOf('/private/media/');
    if (privateIdx >= 0) {
      const key = path.slice(privateIdx + 1).replace(/^\/+/, '');
      return key ? { driver: 'local', key, visibility: 'private', bucket } : null;
    }
    const filesIdx = path.indexOf('/files/');
    if (filesIdx >= 0) {
      const key = path.slice(filesIdx + 1).replace(/^\/+/, '');
      return key ? { driver: 'local', key, visibility: 'public', bucket } : null;
    }
    return null;
  }

  private inferKindFromUrl(url: string): MediaKind {
    const lower = url.toLowerCase();
    if (/(\.png|\.jpe?g|\.webp|\.gif|\.avif)(\?|#|$)/.test(lower)) return 'image';
    if (/(\.mp4|\.webm|\.mov|\.m4v)(\?|#|$)/.test(lower)) return 'video';
    return 'document';
  }

  private async upsertBackfilledAsset(params: {
    url: string;
    ownerId?: string | null;
    kind: MediaKind;
    visibility?: MediaVisibility;
    label: string;
  }) {
    const ref = this.extractManagedStorageRef(params.url);
    if (!ref)
      return {
        created: false,
        skipped: true,
        reason: 'unmanaged_url' as const,
        id: undefined as string | undefined,
      };

    const existing = await this.db.findFirst('mediaAsset', {
      where: {
        storage_driver: ref.driver,
        storage_bucket: ref.bucket,
        storage_key: ref.key,
        status: { not: 'deleted' },
      },
      select: { id: true },
    });
    if (existing)
      return { created: false, skipped: true, reason: 'exists' as const, id: existing.id };

    const visibility = params.visibility ?? ref.visibility;
    const filename = ref.key.split('/').pop() || 'file';
    const ext = filename.includes('.') ? '.' + filename.split('.').pop()!.toLowerCase() : '';
    const mime =
      Object.entries(MIME_EXTENSIONS).find(([, e]) => e === ext)?.[0] ||
      (params.kind === 'image'
        ? 'image/jpeg'
        : params.kind === 'video'
          ? 'video/mp4'
          : 'application/octet-stream');

    const asset = await this.db.create('mediaAsset', {
      data: {
        owner_id: params.ownerId,
        filename,
        original_name: filename,
        mime_type: mime,
        size: 0,
        kind: params.kind,
        visibility,
        status: 'active',
        storage_driver: ref.driver,
        storage_bucket: ref.bucket,
        storage_key: ref.key,
        path: `/${ref.key}`,
        url: visibility === 'public' ? params.url : null,
        metadata: {
          backfilled: true,
          source: params.label,
          storageAlias: this.storage.aliasForBucket(ref.driver, ref.bucket),
        } as any,
      },
      select: { id: true },
    });
    return { created: true, skipped: false, id: asset.id };
  }

  async backfillManagedMediaAssets(options?: { dryRun?: boolean; limit?: number }) {
    const dryRun = options?.dryRun === true;
    const limit = Math.min(Math.max(options?.limit ?? 500, 1), 5000);
    const stats = {
      scanned: 0,
      created: 0,
      existing: 0,
      skipped: 0,
      errors: 0,
      dryRun,
      samples: [] as any[],
    };

    const record = async (
      url: string | null | undefined,
      meta: {
        ownerId?: string | null;
        kind: MediaKind;
        visibility?: MediaVisibility;
        label: string;
      },
    ) => {
      if (!url) return null as string | null;
      stats.scanned++;
      if (stats.scanned > limit) return null;
      const ref = this.extractManagedStorageRef(url);
      if (!ref) {
        stats.skipped++;
        return null;
      }
      if (dryRun) {
        const exists = await this.db.findFirst('mediaAsset', {
          where: {
            storage_driver: ref.driver,
            storage_bucket: ref.bucket,
            storage_key: ref.key,
            status: { not: 'deleted' },
          },
          select: { id: true },
        });
        if (exists) {
          stats.existing++;
          return exists.id;
        }
        stats.created++;
        if (stats.samples.length < 20) stats.samples.push({ url, ...meta, ref });
        return null;
      }
      try {
        const res = await this.upsertBackfilledAsset({ url, ...meta });
        if (res.created) stats.created++;
        else if (res.reason === 'exists') stats.existing++;
        else stats.skipped++;
        return res.id ?? null;
      } catch {
        stats.errors++;
        return null;
      }
    };

    const users = await this.db.findMany('user', {
      where: { avatar_url: { not: null } },
      select: { id: true, avatar_url: true, avatar_asset_id: true } as any,
      take: limit,
    });
    for (const u of users as any[]) {
      const assetId = await record(u.avatar_url, {
        ownerId: u.id,
        kind: 'image',
        visibility: 'public',
        label: 'user.avatar_url',
      });
      if (!dryRun && assetId && !u.avatar_asset_id)
        await this.db
          .updateOne('user', { where: { id: u.id }, data: { avatar_asset_id: assetId } as any })
          .catch(() => undefined);
    }

    const marketplaces = await this.db.findMany('marketplace', {
      select: {
        id: true,
        owner_id: true,
        logo_url: true,
        logo_asset_id: true,
        banner_url: true,
        banner_asset_id: true,
        payment_qr_url: true,
        payment_qr_asset_id: true,
        images: true,
        videos: true,
      } as any,
      take: limit,
    });
    for (const m of marketplaces as any[]) {
      const logoAssetId = await record(m.logo_url, {
        ownerId: m.owner_id,
        kind: 'image',
        visibility: 'public',
        label: 'marketplace.logo_url',
      });
      const bannerAssetId = await record(m.banner_url, {
        ownerId: m.owner_id,
        kind: 'image',
        visibility: 'public',
        label: 'marketplace.banner_url',
      });
      const paymentQrAssetId = await record(m.payment_qr_url, {
        ownerId: m.owner_id,
        kind: 'image',
        visibility: 'public',
        label: 'marketplace.payment_qr_url',
      });
      for (const url of m.images || [])
        await record(url, {
          ownerId: m.owner_id,
          kind: 'image',
          visibility: 'public',
          label: 'marketplace.images',
        });
      for (const url of m.videos || [])
        await record(url, {
          ownerId: m.owner_id,
          kind: 'video',
          visibility: 'public',
          label: 'marketplace.videos',
        });
      if (!dryRun) {
        const data: any = {};
        if (logoAssetId && !m.logo_asset_id) data.logo_asset_id = logoAssetId;
        if (bannerAssetId && !m.banner_asset_id) data.banner_asset_id = bannerAssetId;
        if (paymentQrAssetId && !m.payment_qr_asset_id) data.payment_qr_asset_id = paymentQrAssetId;
        if (Object.keys(data).length)
          await this.db
            .updateOne('marketplace', { where: { id: m.id }, data })
            .catch(() => undefined);
      }
    }

    const products = await this.db.findMany('product', {
      where: { image_url: { not: null } },
      select: {
        id: true,
        image_url: true,
        image_asset_id: true,
        marketplace: { select: { owner_id: true } },
      } as any,
      take: limit,
    });
    for (const p of products as any[]) {
      const assetId = await record(p.image_url, {
        ownerId: p.marketplace?.owner_id,
        kind: 'image',
        visibility: 'public',
        label: 'product.image_url',
      });
      if (!dryRun && assetId && !p.image_asset_id)
        await this.db
          .updateOne('product', { where: { id: p.id }, data: { image_asset_id: assetId } as any })
          .catch(() => undefined);
    }

    const categories = await this.db.findMany('category', {
      where: { image: { not: null } } as any,
      select: { id: true, image: true, image_asset_id: true } as any,
      take: limit,
    });
    for (const c of categories as any[]) {
      const assetId = await record(c.image, {
        kind: 'image',
        visibility: 'public',
        label: 'category.image',
      });
      if (!dryRun && assetId && !c.image_asset_id)
        await this.db
          .updateOne('category', { where: { id: c.id }, data: { image_asset_id: assetId } as any })
          .catch(() => undefined);
    }

    const ads = await this.db.findMany('ad', {
      select: {
        id: true,
        marketplace: { select: { owner_id: true } },
        media_urls: true,
        poster_url: true,
        poster_asset_id: true,
        thumbnail_urls: true,
        media_type: true,
      } as any,
      take: limit,
    });
    for (const ad of ads as any[]) {
      const kind: MediaKind = String(ad.media_type).includes('video') ? 'video' : 'image';
      for (const url of ad.media_urls || [])
        await record(url, {
          ownerId: ad.marketplace?.owner_id,
          kind,
          visibility: 'public',
          label: 'ad.media_urls',
        });
      const posterAssetId = await record(ad.poster_url, {
        ownerId: ad.marketplace?.owner_id,
        kind: 'image',
        visibility: 'public',
        label: 'ad.poster_url',
      });
      for (const url of ad.thumbnail_urls || [])
        await record(url, {
          ownerId: ad.marketplace?.owner_id,
          kind: 'image',
          visibility: 'public',
          label: 'ad.thumbnail_urls',
        });
      if (!dryRun && posterAssetId && !ad.poster_asset_id)
        await this.db
          .updateOne('ad', {
            where: { id: ad.id },
            data: { poster_asset_id: posterAssetId } as any,
          })
          .catch(() => undefined);
    }

    const pages = await this.db.findMany('marketplacePage', {
      select: { id: true, marketplace: { select: { owner_id: true } }, images: true },
      take: limit,
    });
    for (const page of pages)
      for (const url of page.images || [])
        await record(url, {
          ownerId: page.marketplace?.owner_id,
          kind: 'image',
          visibility: 'public',
          label: 'page.images',
        });

    return stats;
  }

  async cleanupOrphanedMediaAssets(options?: {
    dryRun?: boolean;
    limit?: number;
    quarantineMissing?: boolean;
    actorId?: string;
    actorRole?: string;
  }) {
    const dryRun = options?.dryRun === true;
    const quarantineMissing = options?.quarantineMissing === true;
    const limit = Math.min(Math.max(options?.limit ?? 200, 1), 2000);

    const deletedAssets = await this.db.findMany('mediaAsset', {
      where: { status: 'deleted' },
      select: { id: true, storage_driver: true, storage_bucket: true, storage_key: true },
      take: limit,
      orderBy: { created_at: 'asc' },
    });

    const result = {
      scannedDeleted: deletedAssets.length,
      removedObjects: 0,
      missingObjects: 0,
      quarantined: 0,
      errors: 0,
      dryRun,
      deletedIds: [] as string[],
      quarantinedIds: [] as string[],
    };

    for (const asset of deletedAssets) {
      if (dryRun) {
        result.deletedIds.push(asset.id);
        continue;
      }
      try {
        const exists = await this.storage.objectExists(
          asset.storage_driver as any,
          asset.storage_key,
          asset.storage_bucket,
        );
        if (exists) {
          await this.storage.deleteObject(
            asset.storage_driver as any,
            asset.storage_key,
            asset.storage_bucket,
          );
          result.removedObjects++;
        } else {
          result.missingObjects++;
        }
        result.deletedIds.push(asset.id);
      } catch {
        result.errors++;
      }
    }

    if (quarantineMissing) {
      const activeAssets = await this.db.findMany('mediaAsset', {
        where: { status: 'active' },
        select: { id: true, storage_driver: true, storage_bucket: true, storage_key: true },
        take: limit,
        orderBy: { created_at: 'asc' },
      });
      for (const asset of activeAssets) {
        try {
          const exists = await this.storage.objectExists(
            asset.storage_driver as any,
            asset.storage_key,
            asset.storage_bucket,
          );
          if (!exists) {
            if (!dryRun) {
              await this.db.updateOne('mediaAsset', {
                where: { id: asset.id },
                data: { status: 'quarantined' },
              });
            }
            result.quarantined++;
            result.quarantinedIds.push(asset.id);
          }
        } catch {
          result.errors++;
        }
      }
    }

    if (!dryRun && (result.removedObjects > 0 || result.quarantined > 0 || result.errors > 0)) {
      await this.audit
        .log({
          actorId: options?.actorId ?? null,
          actorType: options?.actorRole ?? 'system',
          source: options?.actorId ? 'api' : 'system',
          action: 'media.assets.cleanup',
          entityType: 'media_asset',
          entityId: null,
          details: result as any,
        })
        .catch(() => undefined);
    }

    return result;
  }

  async quarantineAssetForAdmin(id: string, actorId: string, actorRole: string, reason?: string) {
    if (actorRole !== 'admin') throw new ForbiddenException('Admin access required');
    const asset = await this.db.findOne('mediaAsset', { where: { id } });
    if (!asset) throw new NotFoundException('Media asset not found');
    const updated = await this.db.updateOne('mediaAsset', {
      where: { id },
      data: {
        status: 'quarantined',
        metadata: {
          ...((asset.metadata as any) || {}),
          quarantine_reason: reason ?? null,
          quarantined_at: new Date().toISOString(),
          quarantined_by: actorId,
        } as any,
      },
    });
    await this.audit
      .log({
        actorId,
        actorType: actorRole,
        source: 'api',
        action: 'media.asset.quarantine',
        entityType: 'media_asset',
        entityId: id,
        details: { reason: reason ?? null } as any,
      })
      .catch(() => undefined);
    return { id: updated.id, status: updated.status };
  }

  async listQuarantinedAssetsForAdmin(
    actorRole: string,
    query?: { page?: number; pageSize?: number },
  ) {
    if (actorRole !== 'admin') throw new ForbiddenException('Admin access required');
    const page = Math.max(1, Number(query?.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20));
    const [items, total] = await this.db.transaction<any[]>([
      this.db.findMany('mediaAsset', {
        where: { status: 'quarantined' },
        orderBy: { updated_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.count('mediaAsset', { where: { status: 'quarantined' } }),
    ]);
    return { items, page, pageSize, total };
  }

  async restoreAssetForAdmin(id: string, actorId: string, actorRole: string) {
    if (actorRole !== 'admin') throw new ForbiddenException('Admin access required');
    const asset = await this.db.findOne('mediaAsset', { where: { id } });
    if (!asset) throw new NotFoundException('Media asset not found');
    const exists = await this.storage
      .objectExists(asset.storage_driver as any, asset.storage_key, asset.storage_bucket)
      .catch(() => false);
    const updated = await this.db.updateOne('mediaAsset', {
      where: { id },
      data: {
        status: 'active',
        metadata: {
          ...((asset.metadata as any) || {}),
          restored_at: new Date().toISOString(),
          restored_by: actorId,
          restored_object_exists: exists,
        } as any,
      },
    });
    await this.audit
      .log({
        actorId,
        actorType: actorRole,
        source: 'api',
        action: 'media.asset.restore',
        entityType: 'media_asset',
        entityId: id,
        details: { objectExists: exists } as any,
      })
      .catch(() => undefined);
    return { id: updated.id, status: updated.status, objectExists: exists };
  }
}
