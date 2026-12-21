import { NotFoundException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { TestStreamsController } from './test-streams.controller';
import { TestStreamsService } from './test-streams.service';

describe('TestStreams', () => {
  const rows = [
    {
      id: 'hls-angel-one',
      title: 'Angel One',
      protocol: 'hls',
      url: 'https://example.com/angel.m3u8',
      features: ['abr', 'multi-audio'],
      provider: 'Shaka demo assets',
      note: 'note',
      isLive: false,
      drmType: null,
      drmLicenseServer: null,
      drmHeaders: null,
      referenceOnly: false,
      sortOrder: 1,
    },
    {
      id: 'dash-bbb-30fps',
      title: 'BBB',
      protocol: 'dash',
      url: 'https://example.com/bbb.mpd',
      features: ['abr'],
      provider: 'Akamai / DASH-IF',
      note: null,
      isLive: false,
      drmType: null,
      drmLicenseServer: null,
      drmHeaders: null,
      referenceOnly: false,
      sortOrder: 2,
    },
    {
      id: 'hls-bitmovin-sintel',
      title: 'Sintel',
      protocol: 'hls',
      url: 'https://example.com/sintel.m3u8',
      features: ['abr', 'captions'],
      provider: 'Bitmovin',
      note: 'ref',
      isLive: false,
      drmType: null,
      drmLicenseServer: null,
      drmHeaders: null,
      referenceOnly: true,
      sortOrder: 101,
    },
  ];

  const prisma = {
    testStreamCatalogMeta: { findUnique: jest.fn().mockResolvedValue({ verifiedAt: '2026-11-28' }) },
    testStream: {
      findMany: jest.fn(async ({ where }: any) => {
        return rows.filter((r) => {
          if (where.referenceOnly !== undefined && r.referenceOnly !== where.referenceOnly) return false;
          if (where.protocol && r.protocol !== where.protocol) return false;
          if (where.features?.has && !r.features.includes(where.features.has)) return false;
          return true;
        });
      }),
      findUnique: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
    },
    testStreamResource: {
      findMany: jest.fn().mockResolvedValue([{ id: 'mux', title: 'Mux', url: 'https://mux.dev', note: 'n', sortOrder: 1 }]),
    },
  } as any;

  const service = new TestStreamsService(prisma);

  it('returns the full catalog with verification metadata', async () => {
    const result = await service.list();
    expect(result.streams.length).toBe(2);
    expect(result.verifiedAt).toBe('2026-11-28');
    expect(result.resources.length).toBe(1);
    expect(result.referenceOnly.length).toBe(1);
  });

  it('filters by protocol and feature', async () => {
    expect((await service.list({ protocol: 'dash' as any })).streams.every((s: { protocol: string }) => s.protocol === 'dash')).toBe(true);
    expect(
      (await service.list({ feature: 'multi-audio' as any })).streams.every((s: { features: string[] }) => s.features.includes('multi-audio')),
    ).toBe(true);
  });

  it('looks up one stream including reference-only entries', async () => {
    expect((await service.findOne('hls-angel-one')).protocol).toBe('hls');
    expect((await service.findOne('hls-bitmovin-sintel')).provider).toBe('Bitmovin');
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['list', 'resources', 'findOne'] as const)('%s is public', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, TestStreamsController.prototype[handler]),
    ).toBe(true);
  });
});
