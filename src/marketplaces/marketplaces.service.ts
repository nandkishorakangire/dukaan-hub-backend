import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { uniqueSlug } from '../common/utils/slug';
import { resolveVideoOrientations } from '../common/utils/video-orientation';
import { AuthenticatedUser, isAdmin, isFullAdmin } from '../common/types/authenticated-user';
import { assessGstRegistration, indianFinancialYearRange, type GstSupplyType } from '../common/gst';
import { decryptField, encryptField } from '../common/crypto-fields';
import { DbService } from '../db/db.service';
import { UploadsService } from '../uploads/uploads.service';
import {
  CreateMarketplaceDto,
  ListMarketplacesQueryDto,
  UpdateMarketplaceDto,
  VendorTaxProfileDto,
} from './dto/marketplace.dto';

function toRad(value: number) {
  return (value * Math.PI) / 180;
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

type MarketplaceCoords = { lat?: number; lng?: number; radiusKm?: number };

/** PAN is private seller data: never expose it on public storefront reads. */
function withoutPan<T extends Record<string, unknown>>(row: T): T {
  const { seller_pan: _sellerPan, ...rest } = row;
  return rest as T;
}

function assertGstProfile(status: string | undefined, gstin: string | undefined | null) {
  if ((status === 'registered' || status === 'composition') && !gstin) {
    throw new BadRequestException(`seller_gstin is required when gst_status is ${status}`);
  }
  if (status === 'unregistered' && gstin) {
    throw new BadRequestException(
      'Set gst_status to registered when a GSTIN is provided (an unregistered seller must not collect GST)',
    );
  }
}

function withDistance<T extends { latitude?: number | null; longitude?: number | null }>(
  rows: T[],
  coords?: MarketplaceCoords,
) {
  if (coords?.lat === undefined || coords?.lng === undefined)
    return rows.map((row) => ({ ...row, distance_km: null as number | null }));
  return rows.map((row) => {
    const lat = row.latitude;
    const lng = row.longitude;
    const d =
      typeof lat === 'number' && typeof lng === 'number'
        ? Number(distanceKm(coords.lat!, coords.lng!, lat, lng).toFixed(2))
        : null;
    return { ...row, distance_km: d };
  });
}

@Injectable()
export class MarketplacesService {
  constructor(
    private readonly db: DbService,
    private readonly uploads: UploadsService,
  ) {}

  async list(
    query: ListMarketplacesQueryDto,
  ): Promise<PaginatedResult<Prisma.MarketplaceGetPayload<object>>> {
    const where: Prisma.MarketplaceWhereInput = {
      is_published: true,
      ...(query.category ? { category: { equals: query.category, mode: 'insensitive' } } : {}),
      ...(query.featured !== undefined ? { is_featured: query.featured } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
              { category: { contains: query.search, mode: 'insensitive' } },
              { address: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const hasCoords = query.lat !== undefined && query.lng !== undefined;
    const distanceSort = query.sort === 'distance' && hasCoords;

    if (distanceSort) {
      const data = await this.db.findMany('marketplace', { where });
      const rows = withDistance(data as any[], {
        lat: query.lat,
        lng: query.lng,
        radiusKm: query.radiusKm,
      })
        .filter((m: any) =>
          query.radiusKm ? m.distance_km !== null && m.distance_km <= query.radiusKm : true,
        )
        .sort((a: any, b: any) => {
          if (a.distance_km === null && b.distance_km === null) return 0;
          if (a.distance_km === null) return 1;
          if (b.distance_km === null) return -1;
          return a.distance_km - b.distance_km || (b.trend_score ?? 0) - (a.trend_score ?? 0);
        });
      const total = rows.length;
      const paged = rows.slice(
        (query.page - 1) * query.limit,
        (query.page - 1) * query.limit + query.limit,
      );
      const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
        paged.flatMap((m: any) => [m.logo_asset_id, m.banner_asset_id, m.payment_qr_asset_id]),
      );
      const resolved = paged.map((m: any) =>
        withoutPan({
          ...m,
          logo_url: (m.logo_asset_id && assetMap.get(m.logo_asset_id)) || m.logo_url,
          banner_url: (m.banner_asset_id && assetMap.get(m.banner_asset_id)) || m.banner_url,
          payment_qr_url:
            (m.payment_qr_asset_id && assetMap.get(m.payment_qr_asset_id)) || m.payment_qr_url,
        }),
      );
      return paginate(resolved as any, total, query.page, query.limit);
    }

    const orderBy: Prisma.MarketplaceOrderByWithRelationInput =
      query.sort === 'rating'
        ? { rating: 'desc' }
        : query.sort === 'newest'
          ? { created_at: 'desc' }
          : query.sort === 'name'
            ? { name: 'asc' }
            : { trend_score: 'desc' };

    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('marketplace', {
        where,
        orderBy: [orderBy, { created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('marketplace', { where }),
    ]);

    const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
      data.flatMap((m: any) => [m.logo_asset_id, m.banner_asset_id, m.payment_qr_asset_id]),
    );
    const resolved = withDistance(data as any[], { lat: query.lat, lng: query.lng }).map((m: any) =>
      withoutPan({
        ...m,
        logo_url: (m.logo_asset_id && assetMap.get(m.logo_asset_id)) || m.logo_url,
        banner_url: (m.banner_asset_id && assetMap.get(m.banner_asset_id)) || m.banner_url,
        payment_qr_url:
          (m.payment_qr_asset_id && assetMap.get(m.payment_qr_asset_id)) || m.payment_qr_url,
      }),
    );

    return paginate(resolved as any, total, query.page, query.limit);
  }

  async trending(limit = 10, coords?: MarketplaceCoords) {
    const take = Math.min(Math.max(limit, 1), 50);
    const data = await this.db.findMany('marketplace', {
      where: { is_published: true },
      orderBy: [{ trend_score: 'desc' }, { rating: 'desc' }],
      take: coords?.lat !== undefined && coords?.lng !== undefined ? 200 : take,
    });
    const withDistances = withDistance(data as any[], coords).map((m: any) => withoutPan(m));
    if (coords?.lat === undefined || coords?.lng === undefined) {
      return withDistances.slice(0, take);
    }
    const radiusKm = coords.radiusKm ?? 10;
    const nearby = withDistances
      .filter((m: any) => m.distance_km !== null && m.distance_km <= radiusKm)
      .sort(
        (a: any, b: any) =>
          (b.trend_score ?? 0) - (a.trend_score ?? 0) ||
          (b.rating ?? 0) - (a.rating ?? 0) ||
          (a.distance_km ?? 0) - (b.distance_km ?? 0),
      );
    // Fall back to global trending when nothing is nearby.
    const rows = nearby.length ? nearby : withDistances;
    return rows.slice(0, take);
  }

  async getById(id: string) {
    const marketplace = await this.db.findOne('marketplace', {
      where: { id },
      include: { owner: { select: { id: true, name: true, avatar_url: true } } },
    });
    if (!marketplace) throw new NotFoundException('Marketplace not found');
    return withoutPan({
      ...marketplace,
      logo_url: await this.uploads.resolvePreferredPublicUrl(
        (marketplace as any).logo_asset_id,
        marketplace.logo_url,
      ),
      banner_url: await this.uploads.resolvePreferredPublicUrl(
        (marketplace as any).banner_asset_id,
        marketplace.banner_url,
      ),
      payment_qr_url: await this.uploads.resolvePreferredPublicUrl(
        (marketplace as any).payment_qr_asset_id,
        marketplace.payment_qr_url,
      ),
    }) as any;
  }

  async getBySlug(slug: string) {
    const marketplace = await this.db.findOne('marketplace', { where: { slug } });
    if (!marketplace) throw new NotFoundException('Marketplace not found');
    return withoutPan(marketplace as any);
  }

  async mine(ownerId: string) {
    const data = await this.db.findMany('marketplace', {
      where: { owner_id: ownerId },
      orderBy: { created_at: 'desc' },
    });
    // Aggregate turnover is all-India per PAN: sum this owner's stores for
    // the current Indian FY (excluding cancelled orders) and assess against
    // the registration threshold, so sellers can act within the 30-day window.
    const { start, end } = indianFinancialYearRange();
    const [turnover, listingTypes] = await Promise.all([
      this.db.aggregate('order', {
        where: {
          marketplace: { owner_id: ownerId },
          status: { not: 'cancelled' },
          created_at: { gte: start, lt: end },
        },
        _sum: { total: true },
      }),
      this.db.findMany('product', {
        where: { marketplace: { owner_id: ownerId } },
        select: { listing_type: true },
        take: 500,
      }),
    ]);
    const types = new Set((listingTypes as any[]).map((p) => p.listing_type));
    const supplyType: GstSupplyType =
      types.has('service') && types.size > 1
        ? 'mixed'
        : types.has('service')
          ? 'services'
          : 'goods';
    const aggregateTurnover = Number((turnover as any)?._sum?.total ?? 0);
    const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
      data.flatMap((m: any) => [m.logo_asset_id, m.banner_asset_id, m.payment_qr_asset_id]),
    );
    return data.map((m: any) => {
      const assessment = assessGstRegistration({
        aggregateTurnover,
        supplyType,
        specialCategoryState: Boolean(m.is_special_category_state),
        status: m.seller_gstin ? 'registered' : 'unregistered',
      });
      return {
        ...m,
        logo_url: (m.logo_asset_id && assetMap.get(m.logo_asset_id)) || m.logo_url,
        banner_url: (m.banner_asset_id && assetMap.get(m.banner_asset_id)) || m.banner_url,
        payment_qr_url:
          (m.payment_qr_asset_id && assetMap.get(m.payment_qr_asset_id)) || m.payment_qr_url,
        gst_turnover_fy: aggregateTurnover,
        gst_threshold: assessment.threshold,
        gst_registration_required: assessment.registrationRequired,
      };
    });
  }

  async create(ownerId: string, dto: CreateMarketplaceDto) {
    assertGstProfile(dto.gst_status, dto.seller_gstin);
    const slug = await uniqueSlug(dto.slug ?? dto.name, async (candidate) => {
      const existing = await this.db.findOne('marketplace', {
        where: { slug: candidate },
        select: { id: true },
      });
      return Boolean(existing);
    });

    const logoUrl = dto.logo_asset_id
      ? await this.uploads.resolvePublicAssetUrl(dto.logo_asset_id, ownerId)
      : dto.logo_url;
    const bannerUrl = dto.banner_asset_id
      ? await this.uploads.resolvePublicAssetUrl(dto.banner_asset_id, ownerId)
      : dto.banner_url;
    const paymentQrUrl = dto.payment_qr_asset_id
      ? await this.uploads.resolvePublicAssetUrl(dto.payment_qr_asset_id, ownerId)
      : dto.payment_qr_url;
    const images = dto.image_asset_ids
      ? await Promise.all(
          dto.image_asset_ids.map((assetId) =>
            this.uploads.resolvePublicAssetUrl(assetId, ownerId),
          ),
        )
      : (dto.images ?? []);
    const videos = dto.video_asset_ids
      ? await Promise.all(
          dto.video_asset_ids.map((assetId) =>
            this.uploads.resolvePublicAssetUrl(assetId, ownerId),
          ),
        )
      : (dto.videos ?? []);
    const orientations = await resolveVideoOrientations(videos, dto.video_orientations);

    const marketplace = await this.db.create('marketplace', {
      data: {
        owner_id: ownerId,
        name: dto.name.trim(),
        slug,
        description: dto.description,
        logo_url: logoUrl,
        logo_asset_id: dto.logo_asset_id,
        banner_url: bannerUrl,
        banner_asset_id: dto.banner_asset_id,
        images,
        videos,
        video_orientations: orientations.map((orientation) => orientation ?? ''),
        amenities: dto.amenities ?? [],
        category: dto.category,
        template: dto.template ?? null,
        ownership: dto.ownership ?? 'company',
        operation: dto.operation ?? 'self_operated',
        seller_model: dto.seller_model ?? 'single_vendor',
        business_model: dto.business_model ?? 'retailer',
        customer_segment: dto.customer_segment ?? 'b2c',
        transaction_model: dto.transaction_model ?? 'direct',
        sales_channel: dto.sales_channel ?? 'online',
        delivery_eta_minutes: dto.delivery_eta_minutes ?? null,
        address: dto.address,
        latitude: dto.latitude,
        longitude: dto.longitude,
        phone: dto.phone,
        email: dto.email?.toLowerCase(),
        timings: (dto.timings ?? undefined) as Prisma.InputJsonValue | undefined,
        upi_id: dto.upi_id,
        gst_status: dto.gst_status ?? 'unregistered',
        is_special_category_state: dto.is_special_category_state ?? false,
        seller_gstin: dto.seller_gstin ?? null,
        seller_pan: encryptField(dto.seller_pan ?? null),
        seller_state: dto.seller_state ?? null,
        gst_enrolment_number: dto.gst_enrolment_number ?? null,
        payment_qr_url: paymentQrUrl,
        payment_qr_asset_id: dto.payment_qr_asset_id,
        accepts_internal_payments: dto.accepts_internal_payments ?? true,
        is_published: dto.is_published ?? true,
        accepts_cod: dto.accepts_cod ?? true,
      } as any,
    });

    // Creating a storefront adds the seller role alongside the buyer role.
    const owner = await this.db.findOne('user', {
      where: { id: ownerId },
      select: { role: true, roles: true },
    });
    if (owner && !owner.roles.includes(Role.seller)) {
      await this.db.updateOne('user', {
        where: { id: ownerId },
        data: {
          roles: [...owner.roles, Role.seller],
          ...(owner.role === Role.admin ? {} : { role: Role.seller }),
        },
      });
    }

    return marketplace;
  }

  async update(id: string, user: AuthenticatedUser, dto: UpdateMarketplaceDto) {
    const marketplace = await this.assertOwned(id, user);
    assertGstProfile(
      dto.gst_status ?? (marketplace as any).gst_status,
      dto.seller_gstin !== undefined ? dto.seller_gstin : (marketplace as any).seller_gstin,
    );

    let slug = marketplace.slug;
    if (dto.slug && dto.slug !== marketplace.slug) {
      slug = await uniqueSlug(dto.slug, async (candidate) => {
        const existing = await this.db.findOne('marketplace', {
          where: { slug: candidate },
          select: { id: true },
        });
        return Boolean(existing);
      });
    }

    const logoUrl =
      dto.logo_asset_id !== undefined
        ? await this.uploads.resolvePublicAssetUrl(dto.logo_asset_id, user.id, user.role)
        : dto.logo_url;
    const bannerUrl =
      dto.banner_asset_id !== undefined
        ? await this.uploads.resolvePublicAssetUrl(dto.banner_asset_id, user.id, user.role)
        : dto.banner_url;
    const paymentQrUrl =
      dto.payment_qr_asset_id !== undefined
        ? await this.uploads.resolvePublicAssetUrl(dto.payment_qr_asset_id, user.id, user.role)
        : dto.payment_qr_url;
    const images =
      dto.image_asset_ids !== undefined
        ? await Promise.all(
            dto.image_asset_ids.map((assetId) =>
              this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role),
            ),
          )
        : dto.images;
    const videos =
      dto.video_asset_ids !== undefined
        ? await Promise.all(
            dto.video_asset_ids.map((assetId) =>
              this.uploads.resolvePublicAssetUrl(assetId, user.id, user.role),
            ),
          )
        : dto.videos;

    let videoOrientations: string[] | undefined;
    if (videos !== undefined || dto.video_orientations !== undefined) {
      const urls = videos ?? marketplace.videos;
      const resolved = await resolveVideoOrientations(urls, dto.video_orientations);
      videoOrientations = resolved.map((orientation) => orientation ?? '');
    }

    return this.db.updateOne('marketplace', {
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(logoUrl !== undefined ? { logo_url: logoUrl } : {}),
        ...(dto.logo_asset_id !== undefined ? { logo_asset_id: dto.logo_asset_id } : {}),
        ...(bannerUrl !== undefined ? { banner_url: bannerUrl } : {}),
        ...(dto.banner_asset_id !== undefined ? { banner_asset_id: dto.banner_asset_id } : {}),
        ...(images !== undefined ? { images } : {}),
        ...(videos !== undefined ? { videos } : {}),
        ...(videoOrientations !== undefined ? { video_orientations: videoOrientations } : {}),
        ...(dto.amenities !== undefined ? { amenities: dto.amenities } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.template !== undefined ? { template: dto.template } : {}),
        ...(dto.ownership !== undefined ? { ownership: dto.ownership } : {}),
        ...(dto.operation !== undefined ? { operation: dto.operation } : {}),
        ...(dto.seller_model !== undefined ? { seller_model: dto.seller_model } : {}),
        ...(dto.business_model !== undefined ? { business_model: dto.business_model } : {}),
        ...(dto.customer_segment !== undefined ? { customer_segment: dto.customer_segment } : {}),
        ...(dto.transaction_model !== undefined
          ? { transaction_model: dto.transaction_model }
          : {}),
        ...(dto.sales_channel !== undefined ? { sales_channel: dto.sales_channel } : {}),
        ...(dto.delivery_eta_minutes !== undefined
          ? { delivery_eta_minutes: dto.delivery_eta_minutes }
          : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
        ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.email !== undefined ? { email: dto.email.toLowerCase() } : {}),
        ...(dto.timings !== undefined
          ? { timings: dto.timings as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.upi_id !== undefined ? { upi_id: dto.upi_id } : {}),
        ...(dto.gst_status !== undefined ? { gst_status: dto.gst_status } : {}),
        ...(dto.is_special_category_state !== undefined
          ? { is_special_category_state: dto.is_special_category_state }
          : {}),
        ...(dto.seller_gstin !== undefined ? { seller_gstin: dto.seller_gstin || null } : {}),
        ...(dto.seller_pan !== undefined
          ? { seller_pan: encryptField(dto.seller_pan || null) }
          : {}),
        ...(dto.seller_state !== undefined ? { seller_state: dto.seller_state || null } : {}),
        ...(dto.gst_enrolment_number !== undefined
          ? { gst_enrolment_number: dto.gst_enrolment_number || null }
          : {}),
        ...(paymentQrUrl !== undefined ? { payment_qr_url: paymentQrUrl } : {}),
        ...(dto.payment_qr_asset_id !== undefined
          ? { payment_qr_asset_id: dto.payment_qr_asset_id }
          : {}),
        ...(dto.accepts_internal_payments !== undefined
          ? { accepts_internal_payments: dto.accepts_internal_payments }
          : {}),
        ...(dto.is_published !== undefined ? { is_published: dto.is_published } : {}),
        ...(dto.accepts_cod !== undefined ? { accepts_cod: dto.accepts_cod } : {}),
        ...(dto.is_featured !== undefined && isFullAdmin(user)
          ? { is_featured: dto.is_featured }
          : {}),
      } as any,
    });
  }

  /** Owner-only masked view of the private KYC profile (never audit-logged with values). */
  private maskVendorTaxProfile(profile: any) {
    if (!profile) return null;
    const mask = (value?: string | null) => {
      const plain = decryptField(value);
      return plain ? `••••${plain.slice(-4)}` : null;
    };
    return {
      id: profile.id,
      marketplace_id: profile.marketplace_id,
      legal_name: profile.legal_name ?? null,
      entity_type: profile.entity_type ?? null,
      pan: mask(profile.pan),
      bank_account_number: mask(profile.bank_account_number),
      ifsc: profile.ifsc ?? null,
      state_code: profile.state_code ?? null,
      seller_gstin: profile.seller_gstin ?? null,
      gst_enrolment_number: profile.gst_enrolment_number ?? null,
      bank_verification_status: profile.bank_verification_status ?? 'unverified',
      bank_verified_at: profile.bank_verified_at ?? null,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
    };
  }

  async getVendorTaxProfile(id: string, user: AuthenticatedUser) {
    await this.assertOwned(id, user);
    const profile = await this.db.findOne('vendorTaxProfile', { where: { marketplace_id: id } });
    return this.maskVendorTaxProfile(profile);
  }

  /**
   * Penny-drop bank verification via RazorpayX account validation.
   * Best-effort: when RazorpayX keys/activation are unavailable the profile
   * is marked 'skipped' (never verified) rather than failing the request.
   */
  async verifyVendorBankAccount(id: string, user: AuthenticatedUser) {
    await this.assertOwned(id, user);
    const profile: any = await this.db.findOne('vendorTaxProfile', {
      where: { marketplace_id: id },
    });
    if (!profile) throw new NotFoundException('Vendor tax profile not found');
    const accountNumber = decryptField(profile.bank_account_number);
    const ifsc = profile.ifsc;
    const keyId = process.env.RAZORPAY_KEY_ID ?? '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET ?? '';
    const mark = async (status: string, verifiedAt: Date | null) => {
      const updated = await this.db.updateOne('vendorTaxProfile', {
        where: { marketplace_id: id },
        data: { bank_verification_status: status, bank_verified_at: verifiedAt },
      } as any);
      return this.maskVendorTaxProfile(updated);
    };
    if (!accountNumber || !ifsc || !keyId || !keySecret) {
      return mark('skipped', null);
    }
    try {
      const authorization = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const res = await fetch('https://api.razorpay.com/v1/fund_accounts/validations', {
        method: 'POST',
        headers: { Authorization: `Basic ${authorization}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          account_number: accountNumber,
          ifsc,
          validation_type: 'pennydrop',
          reference_id: `kyc-${id.slice(0, 8)}-${Date.now().toString(36)}`,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data: any = await res.json().catch(() => null);
      const validationStatus = String(data?.status ?? data?.validation_status ?? '').toLowerCase();
      if (
        res.ok &&
        (validationStatus === 'valid' || validationStatus === 'success' || data?.account_name)
      ) {
        return mark('verified', new Date());
      }
      return mark('failed', null);
    } catch {
      return mark('skipped', null);
    }
  }

  async upsertVendorTaxProfile(id: string, user: AuthenticatedUser, dto: VendorTaxProfileDto) {
    await this.assertOwned(id, user);
    const data = {
      ...dto,
      pan: encryptField(dto.pan),
      bank_account_number: encryptField(dto.bank_account_number),
    };
    const profile = await this.db.upsert('vendorTaxProfile', {
      where: { marketplace_id: id },
      update: { ...data },
      create: { marketplace_id: id, ...data },
    } as any);
    return this.maskVendorTaxProfile(profile);
  }

  async remove(id: string, user: AuthenticatedUser) {
    await this.assertOwned(id, user);
    await this.db.deleteOne('marketplace', { where: { id } });
    return { success: true };
  }

  async adminList(query: {
    page: number;
    limit: number;
    search?: string;
    published?: boolean;
    featured?: boolean;
  }) {
    const search = query.search?.trim();
    const where: Prisma.MarketplaceWhereInput = {
      ...(query.published !== undefined ? { is_published: query.published } : {}),
      ...(query.featured !== undefined ? { is_featured: query.featured } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
              { owner: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('marketplace', {
        where,
        include: { owner: { select: { id: true, name: true, email: true } } },
        orderBy: [{ created_at: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('marketplace', { where }),
    ]);
    const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
      data.flatMap((m: any) => [m.logo_asset_id, m.banner_asset_id, m.payment_qr_asset_id]),
    );
    const resolved = data.map((m: any) => ({
      ...m,
      logo_url: (m.logo_asset_id && assetMap.get(m.logo_asset_id)) || m.logo_url,
      banner_url: (m.banner_asset_id && assetMap.get(m.banner_asset_id)) || m.banner_url,
      payment_qr_url:
        (m.payment_qr_asset_id && assetMap.get(m.payment_qr_asset_id)) || m.payment_qr_url,
    }));
    return paginate(resolved as any, total, query.page, query.limit);
  }

  /** Loads a marketplace and verifies that the caller owns it (admins bypass). */
  async assertOwned(id: string, user: AuthenticatedUser) {
    const marketplace = await this.db.findOne('marketplace', { where: { id } });
    if (!marketplace) throw new NotFoundException('Marketplace not found');
    if (marketplace.owner_id !== user.id && !isAdmin(user)) {
      throw new ForbiddenException('You do not have access to this marketplace');
    }
    return marketplace;
  }
}
