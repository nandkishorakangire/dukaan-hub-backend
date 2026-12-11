import { AdMediaType, Role } from '@prisma/client';

import type { AuthenticatedUser } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { PrismaService } from '../db/prisma.service';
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
    marketplace_id: 'mp-1' as string | null,
  };

  const admin = {
    id: 'admin-1',
    email: 'admin@example.com',
    name: 'Admin',
    role: Role.admin,
    roles: [Role.admin],
  } as AuthenticatedUser;

  const seller = {
    id: 'seller-1',
    email: 'seller@example.com',
    name: 'Seller',
    role: Role.seller,
    roles: [Role.seller],
  } as AuthenticatedUser;

  const createService = (overrides: Partial<typeof record> = {}) => {
    const current = { ...record, ...overrides };
    const ad = {
      findUnique: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue([current]),
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    };
    const prisma = {
      ad,
      // Prisma passes already-started promises, not callbacks.
      $transaction: jest.fn((operations: unknown[]) => Promise.all(operations)),
    } as any;
    const db: any = {
      findOne: jest.fn((m: string, a: any) => (prisma as any)[m].findUnique(a)),
      findMany: jest.fn((m: string, a: any) => (prisma as any)[m].findMany(a)),
      count: jest.fn((m: string, a: any) => (prisma as any)[m].count(a)),
      create: jest.fn((m: string, a: any) => (prisma as any)[m].create(a)),
      updateOne: jest.fn((m: string, a: any) => (prisma as any)[m].update(a)),
      deleteOne: jest.fn((m: string, a: any) => (prisma as any)[m].delete(a)),
      transaction: jest.fn((operations: unknown[]) => Promise.all(operations as any)),
    };
    const tracking = {
      issue: jest.fn().mockReturnValue('tracking-token'),
    } as unknown as AdTrackingService;
    const marketplaces = { assertOwned: jest.fn().mockResolvedValue(undefined) } as any;
    const uploads = {
      resolvePublicAssetUrl: jest.fn(),
      resolvePreferredPublicUrl: jest.fn((_assetId: string | null, fallback: string | null) =>
        Promise.resolve(fallback),
      ),
    } as any;
    return {
      service: new AdsService(db, marketplaces, tracking, uploads),
      findMany: ad.findMany,
      findUnique: ad.findUnique,
      tracking,
      assertOwned: marketplaces.assertOwned,
      db,
      prisma,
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

  it('scopes seller lists to owned storefronts', async () => {
    const { service, findMany } = createService();
    await service.mine(seller, query());
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ marketplace: { owner_id: seller.id } }),
      }),
    );
  });

  it('does not scope admin lists to owned storefronts', async () => {
    const { service, findMany } = createService();
    await service.mine(admin, query());
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.not.objectContaining({ marketplace: expect.anything() }),
      }),
    );
  });

  it('checks storefront ownership for seller management detail', async () => {
    const { service, assertOwned } = createService();
    await service.mineById(seller, record.id);
    expect(assertOwned).toHaveBeenCalledWith('mp-1', seller);
  });

  it('rejects seller management of a platform ad without a storefront', async () => {
    const { service } = createService({ marketplace_id: null });
    await expect(service.mineById(seller, record.id)).rejects.toThrow(
      'You do not have access to this ad',
    );
  });

  it('requires a storefront when a seller creates an ad', async () => {
    const { service } = createService();
    await expect(
      service.create(seller, {
        title: 'Sample',
        media_urls: ['https://example.com/a.png'],
      } as any),
    ).rejects.toThrow('marketplace_id is required for storefront ads');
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
