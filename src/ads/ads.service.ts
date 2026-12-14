import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdMediaType, Prisma } from '@prisma/client';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin, isFullAdmin } from '../common/types/authenticated-user';
import { probeVideoOrientation } from '../common/utils/video-orientation';
import { DbService } from '../db/db.service';
import { UploadsService } from '../uploads/uploads.service';
import { AdTrackingService } from '../video-analytics/ad-tracking.service';
import {
  CreateAdDto,
  CreatePreAppAdDto,
  ListAdsQueryDto,
  ListPreAppAdsQueryDto,
  ListStoryAdsQueryDto,
  UpdateAdDto,
  UpdatePreAppAdDto,
} from './dto/ad.dto';

const adInclude = {
  marketplace: { select: { id: true, name: true, slug: true, logo_url: true } },
} satisfies Prisma.AdInclude;

export type AdWithMarketplace = Prisma.AdGetPayload<{ include: typeof adInclude }>;
export type AdWithTracking = AdWithMarketplace & { tracking_token?: string | null };

const isVideoMedia = (type: AdMediaType) => type === 'video' || type === 'status_video';
const isStatusMedia = (type: AdMediaType) => type === 'status_image' || type === 'status_video';

/** Resolve the ordered media list; the first item is the primary media. */
function resolveMediaList(mediaUrls: string[] | undefined, fallback: string[] = []) {
  const urls = mediaUrls?.length ? mediaUrls : fallback;
  const primary = urls[0];
  if (!primary) {
    throw new BadRequestException('media_urls must contain at least one item');
  }
  return { urls, primary };
}

@Injectable()
export class AdsService {
  constructor(
    private readonly db: DbService,
    private readonly marketplaces: MarketplacesService,
    private readonly tracking: AdTrackingService,
    private readonly uploads: UploadsService,
  ) {}

  /** Ads that are currently live. */
  async listPublic(query: ListAdsQueryDto): Promise<PaginatedResult<AdWithMarketplace>> {
    const now = new Date();
    const where: Prisma.AdWhereInput = {
      // This endpoint is public; paused ads are only visible through /ads/mine.
      is_active: true,
      ...(query.marketplace_id ? { marketplace_id: query.marketplace_id } : {}),
      ...(query.media_type ? { media_type: query.media_type } : {}),
      AND: [
        { OR: [{ starts_at: null }, { starts_at: { lte: now } }] },
        { OR: [{ ends_at: null }, { ends_at: { gte: now } }] },
      ],
    };

    return this.paginateAds(where, query);
  }

  /** Ads owned by the caller's storefronts (admins see everything). */
  async mine(
    user: AuthenticatedUser,
    query: ListAdsQueryDto,
  ): Promise<PaginatedResult<AdWithMarketplace>> {
    const where: Prisma.AdWhereInput = {
      ...(isAdmin(user) ? {} : { marketplace: { owner_id: user.id } }),
      ...(query.marketplace_id ? { marketplace_id: query.marketplace_id } : {}),
      ...(query.active !== undefined ? { is_active: query.active } : {}),
    };

    return this.paginateAds(where, query);
  }

  /**
   * Status-style ads for the app-open story tray. Ads are ordered by the
   * seller's sort_order and hard-capped so cold start stays fast.
   */
  async listStories(query: ListStoryAdsQueryDto): Promise<PaginatedResult<AdWithMarketplace>> {
    const now = new Date();
    const limit = Math.min(Math.max(query.limit || 2, 1), 5);
    const where: Prisma.AdWhereInput = {
      is_active: true,
      media_type: { in: [AdMediaType.status_image, AdMediaType.status_video] },
      ...(query.marketplace_id ? { marketplace_id: query.marketplace_id } : {}),
      AND: [
        { OR: [{ starts_at: null }, { starts_at: { lte: now } }] },
        { OR: [{ ends_at: null }, { ends_at: { gte: now } }] },
      ],
    };
    return this.paginateAds(where, { ...query, limit });
  }

  async getById(id: string): Promise<AdWithTracking> {
    // Deep links and detail views play ads directly, so they need the same
    // short-lived tracking token that the list endpoints already attach.
    const ad: any = await this.findAdOrThrow(id);
    ad.poster_url = await this.uploads.resolvePreferredPublicUrl(ad.poster_asset_id, ad.poster_url);
    return this.withTrackingToken(ad);
  }

  /** Public detail must match the public list's live-only guarantee. */
  async getPublicById(id: string): Promise<AdWithTracking> {
    const ad = await this.findAdOrThrow(id);
    const now = new Date();
    if (
      !ad.is_active ||
      (ad.starts_at && new Date(ad.starts_at) > now) ||
      (ad.ends_at && new Date(ad.ends_at) < now)
    ) {
      throw new NotFoundException('Ad not found');
    }
    return this.withTrackingToken(ad);
  }

  /** Editors need their own ad even when it is paused or scheduled. */
  async mineById(user: AuthenticatedUser, id: string): Promise<AdWithTracking> {
    const ad = await this.getById(id);
    await this.assertCanManage(ad, user);
    return ad;
  }

  async create(user: AuthenticatedUser, dto: CreateAdDto): Promise<AdWithTracking> {
    if (dto.marketplace_id) {
      await this.marketplaces.assertOwned(dto.marketplace_id, user);
    } else if (!isAdmin(user)) {
      throw new BadRequestException('marketplace_id is required for storefront ads');
    }

    this.assertBillingFields(dto, user);
    this.assertDateRange(dto.starts_at, dto.ends_at);

    const mediaType = dto.media_type ?? 'image';
    const video = isVideoMedia(mediaType);
    const mediaUrls = dto.media_asset_ids
      ? await Promise.all(dto.media_asset_ids.map((assetId) => this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role)))
      : dto.media_urls;
    const { urls, primary } = resolveMediaList(mediaUrls);
    const posterUrl = dto.poster_asset_id ? await this.uploads.resolvePublicAssetUrl(dto.poster_asset_id, user.id, user.role) : dto.poster_url;
    const thumbnailUrls = dto.thumbnail_asset_ids
      ? await Promise.all(dto.thumbnail_asset_ids.map((assetId) => this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role)))
      : (dto.thumbnail_urls ?? []);
    // Both status types wait for one play click, then run their list in order.
    const autoPlay = isStatusMedia(mediaType) ? false : (dto.auto_play ?? true);

    const ad = await this.db.create('ad', {
      data: {
        marketplace_id: dto.marketplace_id ?? null,
        title: dto.title.trim(),
        media_urls: urls,
        media_type: mediaType,
        poster_url: posterUrl ?? null,
        poster_asset_id: dto.poster_asset_id ?? null,
        thumbnail_urls: thumbnailUrls,
        video_orientation: video
          ? (dto.video_orientation ?? (await probeVideoOrientation(primary)))
          : null,
        link_url: dto.link_url,
        category: dto.category?.trim() || null,
        placement: dto.placement?.trim() || null,
        sort_order: dto.sort_order ?? 0,
        duration_ms: dto.duration_ms ?? null,
        pausable: dto.pausable ?? true,
        auto_play: autoPlay,
        show_sound_control: dto.show_sound_control ?? true,
        muted: dto.muted ?? true,
        starts_at: dto.starts_at ? new Date(dto.starts_at) : null,
        ends_at: dto.ends_at ? new Date(dto.ends_at) : null,
        is_active: dto.is_active ?? true,
        is_sponsored: isFullAdmin(user) ? (dto.is_sponsored ?? false) : false,
        payment_status: isFullAdmin(user)
          ? (dto.payment_status ?? (dto.is_sponsored ? 'pending' : 'not_required'))
          : 'not_required',
        budget_cents: isFullAdmin(user) ? (dto.budget_cents ?? null) : null,
        spent_cents: 0,
      },
      include: adInclude,
    });

    return this.withTrackingToken(ad);
  }

  async update(id: string, user: AuthenticatedUser, dto: UpdateAdDto): Promise<AdWithTracking> {
    const ad = await this.getById(id);
    await this.assertCanManage(ad, user);
    this.assertBillingFields(dto, user);
    this.assertDateRange(
      dto.starts_at ?? ad.starts_at?.toISOString(),
      dto.ends_at ?? ad.ends_at?.toISOString(),
    );

    const mediaType = dto.media_type ?? ad.media_type;
    const video = isVideoMedia(mediaType);
    const currentUrls = ad.media_urls?.length ? ad.media_urls : [];
    const mediaUrls = dto.media_asset_ids !== undefined
      ? await Promise.all(dto.media_asset_ids.map((assetId) => this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role)))
      : dto.media_urls;
    const { urls, primary } = resolveMediaList(mediaUrls, currentUrls);
    const posterUrl = dto.poster_asset_id !== undefined ? await this.uploads.resolvePublicAssetUrl(dto.poster_asset_id, user.id, user.role) : dto.poster_url;
    const thumbnailUrls = dto.thumbnail_asset_ids !== undefined
      ? await Promise.all(dto.thumbnail_asset_ids.map((assetId) => this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role)))
      : dto.thumbnail_urls;
    const mediaChanged =
      primary !== (currentUrls[0] ?? '') ||
      JSON.stringify(urls) !== JSON.stringify(currentUrls) ||
      (dto.media_type !== undefined && dto.media_type !== ad.media_type);
    // Probe orientation only for a video, and only when its media actually
    // changed. Switching an ad to an image clears the now-irrelevant hint.
    const probedOrientation = mediaChanged && video ? await probeVideoOrientation(primary) : null;
    const nextOrientation =
      dto.video_orientation ?? probedOrientation ?? (mediaChanged && !video ? null : undefined);

    // Both status types wait for one play click. Leaving one restores auto-play
    // so a type-only edit does not keep the old tap-to-start behaviour.
    const nextAutoPlay = isStatusMedia(mediaType)
      ? false
      : dto.auto_play !== undefined
        ? dto.auto_play
        : isStatusMedia(ad.media_type)
          ? true
          : undefined;

    const updated = await this.db.updateOne('ad', {
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        media_urls: urls,
        ...(dto.media_type !== undefined ? { media_type: dto.media_type } : {}),
        ...(posterUrl !== undefined ? { poster_url: posterUrl } : {}),
        ...(dto.poster_asset_id !== undefined ? { poster_asset_id: dto.poster_asset_id } : {}),
        ...(thumbnailUrls !== undefined ? { thumbnail_urls: thumbnailUrls } : {}),
        ...(nextOrientation !== undefined ? { video_orientation: nextOrientation } : {}),
        ...(dto.link_url !== undefined ? { link_url: dto.link_url } : {}),
        ...(dto.category !== undefined ? { category: dto.category?.trim() || null } : {}),
        ...(dto.placement !== undefined ? { placement: dto.placement?.trim() || null } : {}),
        ...(dto.sort_order !== undefined ? { sort_order: dto.sort_order } : {}),
        ...(dto.duration_ms !== undefined ? { duration_ms: dto.duration_ms } : {}),
        ...(dto.pausable !== undefined ? { pausable: dto.pausable } : {}),
        ...(nextAutoPlay !== undefined ? { auto_play: nextAutoPlay } : {}),
        ...(dto.show_sound_control !== undefined
          ? { show_sound_control: dto.show_sound_control }
          : {}),
        ...(dto.muted !== undefined ? { muted: dto.muted } : {}),
        ...(dto.starts_at !== undefined
          ? { starts_at: dto.starts_at ? new Date(dto.starts_at) : null }
          : {}),
        ...(dto.ends_at !== undefined
          ? { ends_at: dto.ends_at ? new Date(dto.ends_at) : null }
          : {}),
        ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
        ...(isFullAdmin(user) && dto.is_sponsored !== undefined
          ? { is_sponsored: dto.is_sponsored }
          : {}),
        ...(isFullAdmin(user) && dto.payment_status !== undefined
          ? { payment_status: dto.payment_status }
          : {}),
        ...(isFullAdmin(user) && dto.budget_cents !== undefined
          ? { budget_cents: dto.budget_cents }
          : {}),
        ...(isFullAdmin(user) && dto.spent_cents !== undefined ? { spent_cents: dto.spent_cents } : {}),
      },
      include: adInclude,
    });

    return this.withTrackingToken(updated);
  }

  async remove(id: string, user: AuthenticatedUser): Promise<{ success: true }> {
    const ad = await this.getById(id);
    await this.assertCanManage(ad, user);
    await this.db.deleteOne('ad', { where: { id } });
    return { success: true };
  }

  private async paginateAds(
    where: Prisma.AdWhereInput,
    query: ListAdsQueryDto,
  ): Promise<PaginatedResult<AdWithTracking>> {
    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('ad', {
        where,
        include: adInclude,
        orderBy: [{ sort_order: 'asc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('ad', { where }),
    ]);

    const resolved = await Promise.all(data.map(async (ad: any) => this.withTrackingToken({
      ...ad,
      poster_url: await this.uploads.resolvePreferredPublicUrl(ad.poster_asset_id, ad.poster_url),
    })));
    return paginate(
      resolved as any,
      total,
      query.page,
      query.limit,
    );
  }

  /**
   * Sellers may echo the safe defaults their forms already send; any attempt
   * to activate a paid placement or alter spend is rejected and re-defaulted.
   */
  private assertBillingFields(dto: CreateAdDto | UpdateAdDto, user: AuthenticatedUser): void {
    if (isFullAdmin(user)) return;
    if (dto.is_sponsored === true) {
      throw new ForbiddenException('Only admins can mark an ad as sponsored');
    }
    if (dto.payment_status !== undefined && dto.payment_status !== 'not_required') {
      throw new ForbiddenException('Only admins can change ad payment status');
    }
    if (dto.budget_cents !== undefined && dto.budget_cents !== 0) {
      throw new ForbiddenException('Only admins can set an ad budget');
    }
    if (dto.spent_cents !== undefined && dto.spent_cents !== 0) {
      throw new ForbiddenException('Only admins can change ad spend');
    }
  }

  private async findAdOrThrow(id: string): Promise<AdWithMarketplace> {
    const ad = await this.db.findOne('ad', { where: { id }, include: adInclude });
    if (!ad) throw new NotFoundException('Ad not found');
    return ad;
  }

  private withTrackingToken(ad: AdWithMarketplace): AdWithTracking {
    return { ...ad, tracking_token: this.tracking.issue(ad.id) };
  }

  private async assertCanManage(ad: AdWithMarketplace, user: AuthenticatedUser): Promise<void> {
    if (isAdmin(user)) return;
    if (!ad.marketplace_id) {
      throw new ForbiddenException('You do not have access to this ad');
    }
    await this.marketplaces.assertOwned(ad.marketplace_id, user);
  }

  async listPreAppAdsPublic(query: ListPreAppAdsQueryDto): Promise<PaginatedResult<any>> {
    const now = new Date();
    const where: any = {
      is_active: true,
      ...(query.active !== undefined ? { is_active: query.active } : {}),
      AND: [
        { OR: [{ starts_at: null }, { starts_at: { lte: now } }] },
        { OR: [{ ends_at: null }, { ends_at: { gte: now } }] },
      ],
    };

    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('preAppAd', {
        where,
        orderBy: [{ sort_order: 'asc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('preAppAd', { where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async listPreAppAdsMine(user: AuthenticatedUser, query: ListPreAppAdsQueryDto): Promise<PaginatedResult<any>> {
    if (!isFullAdmin(user)) throw new ForbiddenException('Only admins can list pre-app ads');
    const where: any = {
      ...(query.active !== undefined ? { is_active: query.active } : {}),
    };
    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('preAppAd', {
        where,
        orderBy: [{ sort_order: 'asc' }, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('preAppAd', { where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async createPreAppAd(user: AuthenticatedUser, dto: CreatePreAppAdDto): Promise<any> {
    if (!isFullAdmin(user)) throw new ForbiddenException('Only admins can create pre-app ads');
    this.assertDateRange(dto.starts_at, dto.ends_at);
    return this.db.create('preAppAd', {
      data: {
        title: dto.title?.trim() || null,
        media_url: dto.media_url,
        media_type: dto.media_type ?? 'image',
        sponsor_name: dto.sponsor_name?.trim() || null,
        link_url: dto.link_url ?? null,
        skip_after_ms: dto.skip_after_ms ?? null,
        frequency: dto.frequency ?? 'every-cold-start',
        is_system: dto.is_system ?? false,
        is_active: dto.is_active ?? true,
        starts_at: dto.starts_at ? new Date(dto.starts_at) : null,
        ends_at: dto.ends_at ? new Date(dto.ends_at) : null,
        sort_order: dto.sort_order ?? 0,
      },
    });
  }

  async updatePreAppAd(id: string, user: AuthenticatedUser, dto: UpdatePreAppAdDto): Promise<any> {
    if (!isFullAdmin(user)) throw new ForbiddenException('Only admins can update pre-app ads');
    const existing = await this.db.findOne('preAppAd', { where: { id } });
    if (!existing) throw new NotFoundException('Pre-app ad not found');
    this.assertDateRange(dto.starts_at ?? existing.starts_at?.toISOString(), dto.ends_at ?? existing.ends_at?.toISOString());
    return this.db.updateOne('preAppAd', {
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
        ...(dto.media_url !== undefined ? { media_url: dto.media_url } : {}),
        ...(dto.media_type !== undefined ? { media_type: dto.media_type } : {}),
        ...(dto.sponsor_name !== undefined ? { sponsor_name: dto.sponsor_name?.trim() || null } : {}),
        ...(dto.link_url !== undefined ? { link_url: dto.link_url } : {}),
        ...(dto.skip_after_ms !== undefined ? { skip_after_ms: dto.skip_after_ms } : {}),
        ...(dto.frequency !== undefined ? { frequency: dto.frequency } : {}),
        ...(dto.is_system !== undefined ? { is_system: dto.is_system } : {}),
        ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
        ...(dto.starts_at !== undefined ? { starts_at: dto.starts_at ? new Date(dto.starts_at) : null } : {}),
        ...(dto.ends_at !== undefined ? { ends_at: dto.ends_at ? new Date(dto.ends_at) : null } : {}),
        ...(dto.sort_order !== undefined ? { sort_order: dto.sort_order } : {}),
      },
    });
  }

  async removePreAppAd(id: string, user: AuthenticatedUser): Promise<{ success: true }> {
    if (!isFullAdmin(user)) throw new ForbiddenException('Only admins can delete pre-app ads');
    const existing = await this.db.findOne('preAppAd', { where: { id } });
    if (!existing) throw new NotFoundException('Pre-app ad not found');
    await this.db.deleteOne('preAppAd', { where: { id } });
    return { success: true };
  }

  private assertDateRange(startsAt?: string | null, endsAt?: string | null): void {
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
      throw new BadRequestException('ends_at must be after starts_at');
    }
  }
}
