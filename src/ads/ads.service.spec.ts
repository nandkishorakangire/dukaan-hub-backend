import { AdMediaType, Role } from '@prisma/client';

import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdTrackingService } from '../video-analytics/ad-tracking.service';
import { AdsService } from './ads.service';
import type { ListAdsQueryDto } from './dto/ad.dto';

/** Regression coverage for the public filters and deep-link tracking token. */
describe('AdsService', () => {
  const record = {
    id: 'ad-1',
    title: 'Sample',
    media_urls: ['https://example.com/video.mp4'],
    media_type: AdMediaType.video,
    is_active: true,
    marketplace: null,
  };

  const admin = {
    id: 'admin-1',
    email: 'admin@example.com',
    name: 'Admin',
    role: Role.admin,
    roles: [Role.admin],
  } as AuthenticatedUser;

  const createService = (overrides: Partial<typeof record> = {}) => {
    const current = { ...record, ...overrides };
    const ad = {
      findUnique: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue([current]),
      count: jest.fn().mockResolvedValue(1),
    };
    const prisma = {
      ad,
      // Prisma passes already-started promises, not callbacks.
      $transaction: jest.fn((operations: unknown[]) => Promise.all(operations)),
    } as unknown as PrismaService;
    const tracking = {
      issue: jest.fn().mockReturnValue('tracking-token'),
    } as unknown as AdTrackingService;
    const marketplaces = {} as MarketplacesService;
    const uploads = { resolvePublicAssetUrl: jest.fn() } as any;
    return {
      service: new AdsService(prisma, marketplaces, tracking, uploads),
      findMany: ad.findMany,
      findUnique: ad.findUnique,
      tracking,
    };
  };

  const query = (active?: boolean) =>
    ({ page: 1, limit: 10, active }) as unknown as ListAdsQueryDto;

  it('public list defaults to live ads', async () => {
    const { service, findMany } = createService();
    await service.listPublic(query());
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ is_active: true }) }),
    );
  });

  it('public list ignores an inactive override', async () => {
    const { service, findMany } = createService();
    await service.listPublic(query(false));
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ is_active: true }) }),
    );
  });

  it('mine honours an explicit active filter', async () => {
    const { service, findMany } = createService();
    await service.mine(admin, query(false));
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ is_active: false }) }),
    );
  });

  it('getById returns a tracking token for deep-linked playback', async () => {
    const { service, findUnique, tracking } = createService();
    const result = await service.getById(record.id);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: record.id },
      include: { marketplace: expect.anything() },
    });
    expect(tracking.issue).toHaveBeenCalledWith(record.id);
    expect(result.tracking_token).toBe('tracking-token');
  });

  it('public detail hides a paused ad', async () => {
    const { service, tracking } = createService({ is_active: false });
    await expect(service.getPublicById(record.id)).rejects.toThrow('Ad not found');
    expect(tracking.issue).not.toHaveBeenCalled();
  });

  it('management detail returns a paused ad for editing', async () => {
    const { service } = createService({ is_active: false });
    const result = await service.mineById(admin, record.id);
    expect(result.id).toBe(record.id);
    expect(result.tracking_token).toBe('tracking-token');
  });
});
