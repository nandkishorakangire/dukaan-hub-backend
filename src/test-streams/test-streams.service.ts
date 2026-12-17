import { Injectable, NotFoundException } from '@nestjs/common';
import { StreamingPrismaService } from '../db/streaming-prisma.service';
import type { ListTestStreamsQueryDto } from './dto/list-test-streams.dto';
import type { TestStream, TestStreamResource } from './test-streams.data';

type TestStreamRow = {
  id: string;
  title: string;
  protocol: string;
  url: string;
  features: string[];
  provider: string;
  note: string | null;
  isLive: boolean;
  drmType: string | null;
  drmLicenseServer: string | null;
  drmHeaders: unknown;
  drmCertificateUrl: string | null;
  drmContentId: string | null;
  referenceOnly: boolean;
  sortOrder: number;
};

type TestStreamResourceRow = {
  id: string;
  title: string;
  url: string;
  note: string;
  sortOrder: number;
};

@Injectable()
export class TestStreamsService {
  constructor(private readonly prisma: StreamingPrismaService) {}

  private mapStream(row: TestStreamRow): TestStream {
    const drmHeaders =
      row.drmHeaders && typeof row.drmHeaders === 'object' && !Array.isArray(row.drmHeaders)
        ? (row.drmHeaders as Record<string, string>)
        : undefined;

    return {
      id: row.id,
      title: row.title,
      protocol: row.protocol as TestStream['protocol'],
      url: row.url,
      features: row.features as TestStream['features'],
      provider: row.provider,
      ...(row.note ? { note: row.note } : {}),
      ...(row.isLive ? { isLive: true } : {}),
      ...(row.drmType && row.drmLicenseServer
        ? {
            drm: {
              type: row.drmType as NonNullable<TestStream['drm']>['type'],
              licenseServer: row.drmLicenseServer,
              ...(drmHeaders ? { headers: drmHeaders } : {}),
              ...(row.drmCertificateUrl ? { certificateUrl: row.drmCertificateUrl } : {}),
              ...(row.drmContentId ? { contentId: row.drmContentId } : {}),
            },
          }
        : {}),
    };
  }

  private mapResource(row: { id: string; title: string; url: string; note: string; sortOrder: number }): TestStreamResource {
    return { id: row.id, title: row.title, url: row.url, note: row.note };
  }

  async list(query: ListTestStreamsQueryDto = {}) {
    const [meta, streams, referenceOnly, resources] = await Promise.all([
      this.prisma.testStreamCatalogMeta.findUnique({ where: { id: 'default' } }),
      this.prisma.testStream.findMany({
        where: {
          referenceOnly: false,
          ...(query.protocol ? { protocol: query.protocol } : {}),
          ...(query.feature ? { features: { has: query.feature } } : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.testStream.findMany({
        where: { referenceOnly: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.testStreamResource.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      verifiedAt: meta?.verifiedAt ?? '2026-11-28',
      streams: streams.map((row: TestStreamRow) => this.mapStream(row)),
      referenceOnly: referenceOnly.map((row: TestStreamRow) => this.mapStream(row)),
      resources: resources.map((row: TestStreamResourceRow) => this.mapResource(row)),
    };
  }

  async resources() {
    const rows = await this.prisma.testStreamResource.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row: TestStreamResourceRow) => this.mapResource(row));
  }

  async findOne(id: string): Promise<TestStream> {
    const row = await this.prisma.testStream.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException(`Test stream "${id}" not found`);
    }
    return this.mapStream(row);
  }
}
