import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { PrismaService } from '../db/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UploadsService } from '../uploads/uploads.service';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { paginate } from '../common/dto/pagination.dto';
import {
  BrandingAssetStatusDto,
  CreateBrandingAssetDto,
  ListBrandingAssetsQueryDto,
  RenderBrandingAssetDto,
  UpdateBrandingAssetDto,
} from './dto/branding-asset.dto';

const MAX_SVG_BYTES = 512 * 1024;
const MAX_DIMENSION = 4096;
const DEFAULT_DIMENSIONS: Record<string, { width: number; height: number }> = {
  splash: { width: 1284, height: 2778 },
  icon: { width: 1024, height: 1024 },
  adaptive_foreground: { width: 1024, height: 1024 },
  favicon: { width: 512, height: 512 },
};

const RELEASE_SELECT = {
  id: true,
  platform: true,
  version_name: true,
  version_code: true,
  track: true,
  status: true,
  published_at: true,
  created_at: true,
};

@Injectable()
export class BrandingAssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
  ) {}

  private shape(asset: any) {
    const links = Array.isArray(asset.release_links) ? asset.release_links : [];
    return {
      id: asset.id,
      kind: asset.kind,
      label: asset.label,
      festival: asset.festival ?? null,
      version: asset.version,
      status: asset.status,
      asset_id: asset.asset_id ?? null,
      url: asset.url ?? null,
      svg_source: asset.svg_source ?? null,
      content: asset.content ?? null,
      mime_type: asset.mime_type ?? null,
      size: asset.size ?? null,
      metadata: asset.metadata ?? null,
      published_at: asset.published_at ?? null,
      created_by_id: asset.created_by_id ?? null,
      created_at: asset.created_at,
      updated_at: asset.updated_at,
      usage_count: links.length,
      usages: links.map((l: any) => ({
        release_id: l.release?.id ?? l.release_id,
        platform: l.release?.platform ?? null,
        version_name: l.release?.version_name ?? null,
        version_code: l.release?.version_code ?? null,
        track: l.release?.track ?? null,
        status: l.release?.status ?? null,
        published_at: l.release?.published_at ?? null,
      })),
    };
  }

  async list(query: ListBrandingAssetsQueryDto) {
    const where: any = {
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.festival ? { festival: query.festival } : {}),
    };
    const include = { release_links: { include: { release: { select: RELEASE_SELECT } } } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.brandingAsset.findMany({
        where,
        include,
        orderBy: [
          { kind: 'asc' },
          { festival: 'asc' },
          { version: 'desc' },
          { created_at: 'desc' },
        ],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.brandingAsset.count({ where }),
    ]);
    return paginate(
      rows.map((r) => this.shape(r)),
      total,
      query.page,
      query.limit,
    );
  }

  async get(id: string) {
    const row = await this.prisma.brandingAsset.findUnique({
      where: { id },
      include: { release_links: { include: { release: { select: RELEASE_SELECT } } } },
    });
    if (!row) throw new NotFoundException('Branding asset not found');
    return this.shape(row);
  }

  async create(dto: CreateBrandingAssetDto, user: AuthenticatedUser) {
    const festival = dto.festival?.trim() || null;
    const latest = await this.prisma.brandingAsset.findFirst({
      where: { kind: dto.kind, festival },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const status = dto.status ?? 'draft';
    const row = await this.prisma.brandingAsset.create({
      data: {
        kind: dto.kind,
        label: dto.label.trim(),
        festival,
        version: (latest?.version ?? 0) + 1,
        status,
        asset_id: dto.asset_id ?? null,
        url: dto.url ?? null,
        svg_source: dto.svg_source ?? null,
        content: dto.content ?? null,
        mime_type: dto.mime_type ?? null,
        size: dto.size ?? null,
        metadata: (dto.metadata as any) ?? undefined,
        created_by_id: user.id,
        published_at: status === 'published' ? new Date() : null,
      },
    });
    if (status === 'published') await this.archiveSiblings(row.id, row.kind, row.festival);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'branding_asset.create',
      entityType: 'branding_asset',
      entityId: row.id,
      details: { kind: row.kind, festival: row.festival, version: row.version, status } as any,
    });
    return this.get(row.id);
  }

  /**
   * Render an SVG source to a PNG through sharp, store it like a normal
   * upload and register the result as a new artwork version.
   */
  async render(dto: RenderBrandingAssetDto, user: AuthenticatedUser) {
    const svg = this.validateSvg(dto.svg);
    const defaults = DEFAULT_DIMENSIONS[dto.kind] ?? { width: 1024, height: 1024 };
    const width = Math.min(MAX_DIMENSION, Math.max(16, dto.width ?? defaults.width));
    const height = Math.min(MAX_DIMENSION, Math.max(16, dto.height ?? defaults.height));

    let png: Buffer;
    try {
      png = await sharp(Buffer.from(svg, 'utf8'), {
        density: 144,
        limitInputPixels: MAX_DIMENSION * MAX_DIMENSION * 4,
      })
        .resize(width, height, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
    } catch {
      throw new BadRequestException('SVG could not be rendered');
    }

    const uploaded = await this.uploads.saveBuffer(
      png,
      { originalname: `${dto.kind}-${Date.now()}.png`, mimetype: 'image/png' },
      { creatorId: user.id, visibility: 'public' },
    );

    return this.create(
      {
        kind: dto.kind,
        label: dto.label,
        festival: dto.festival,
        status: dto.status,
        asset_id: uploaded.id,
        url: uploaded.url ?? undefined,
        svg_source: svg,
        mime_type: 'image/png',
        size: png.length,
        metadata: { renderedFromSvg: true, width, height },
      },
      user,
    );
  }

  private validateSvg(input: string): string {
    const svg = String(input || '').trim();
    if (!svg.startsWith('<svg')) throw new BadRequestException('SVG must start with <svg');
    if (Buffer.byteLength(svg, 'utf8') > MAX_SVG_BYTES) {
      throw new BadRequestException(`SVG is too large (max ${MAX_SVG_BYTES / 1024} KB)`);
    }
    if (/<script|<!ENTITY|<!DOCTYPE/i.test(svg)) {
      throw new BadRequestException('SVG must not contain scripts, entities or doctypes');
    }
    if (/(?:href|src)\s*=\s*["']?\s*(?:https?:|file:|\/\/)/i.test(svg)) {
      throw new BadRequestException('SVG must not reference external resources');
    }
    return svg;
  }

  async update(id: string, dto: UpdateBrandingAssetDto, user: AuthenticatedUser) {
    const existing = await this.prisma.brandingAsset.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Branding asset not found');
    const data: any = {};
    if (dto.label !== undefined) data.label = dto.label.trim();
    if (dto.festival !== undefined) data.festival = dto.festival.trim() || null;
    if (dto.url !== undefined) data.url = dto.url;
    if (dto.svg_source !== undefined) data.svg_source = dto.svg_source || null;
    if (dto.content !== undefined) data.content = dto.content || null;
    if (dto.mime_type !== undefined) data.mime_type = dto.mime_type;
    if (dto.size !== undefined) data.size = dto.size;
    if (dto.metadata !== undefined) data.metadata = dto.metadata;
    if (dto.status !== undefined) {
      data.status = dto.status;
      data.published_at = dto.status === 'published' ? new Date() : existing.published_at;
    }
    const row = await this.prisma.brandingAsset.update({ where: { id }, data });
    if (dto.status === 'published') await this.archiveSiblings(row.id, row.kind, row.festival);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'branding_asset.update',
      entityType: 'branding_asset',
      entityId: id,
      details: { changed: Object.keys(data) } as any,
    });
    return this.get(id);
  }

  async setStatus(id: string, status: BrandingAssetStatusDto, user: AuthenticatedUser) {
    return this.update(id, { status } as UpdateBrandingAssetDto, user);
  }

  async remove(id: string, user: AuthenticatedUser) {
    const existing = await this.prisma.brandingAsset.findUnique({
      where: { id },
      include: { _count: { select: { release_links: true } } },
    });
    if (!existing) throw new NotFoundException('Branding asset not found');
    if ((existing as any)._count?.release_links > 0) {
      throw new BadRequestException(
        'This artwork is linked to app releases. Archive it instead of deleting.',
      );
    }
    await this.prisma.brandingAsset.delete({ where: { id } });
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: user.role,
      source: 'api',
      action: 'branding_asset.delete',
      entityType: 'branding_asset',
      entityId: id,
      details: {
        kind: existing.kind,
        festival: existing.festival,
        version: existing.version,
      } as any,
    });
    return { id, deleted: true };
  }

  /** Only one published artwork per kind + festival at a time. */
  private async archiveSiblings(id: string, kind: any, festival: string | null) {
    await this.prisma.brandingAsset.updateMany({
      where: { id: { not: id }, kind, festival, status: 'published' },
      data: { status: 'archived' },
    });
  }
}
