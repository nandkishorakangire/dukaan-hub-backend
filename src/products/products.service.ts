import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paginate } from '../common/dto/pagination.dto';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { DbService } from '../db/db.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UploadsService } from '../uploads/uploads.service';
import { CreateProductDto, ListProductsQueryDto, UpdateProductDto } from './dto/product.dto';

const productInclude = {
  category: { select: { id: true, name: true, slug: true, icon: true, emoji: true } },
} satisfies Prisma.ProductInclude;

function toRad(value: number) {
  return (value * Math.PI) / 180;
}
function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly db: DbService,
    private readonly marketplaces: MarketplacesService,
    private readonly realtime: RealtimeService,
    private readonly uploads: UploadsService,
  ) {}

  async listForMarketplace(marketplaceId: string, query: ListProductsQueryDto) {
    await this.ensureMarketplaceExists(marketplaceId);

    return this.list(
      {
        marketplace_id: marketplaceId,
        is_active: query.include_inactive ? undefined : true,
      },
      query,
    );
  }

  /**
   * Every active product across all storefronts. Backs the home/category rails
   * on the buyer app, which used to rely on bundled mock data.
   */
  async listGlobal(query: ListProductsQueryDto) {
    return this.list({ is_active: true, marketplace: { is_published: true } }, query);
  }

  async adminList(query: ListProductsQueryDto & { marketplace_id?: string; active?: boolean }) {
    const where: Prisma.ProductWhereInput = {
      ...(query.marketplace_id ? { marketplace_id: query.marketplace_id } : {}),
      ...(query.category_id ? { category_id: query.category_id } : {}),
      ...(query.listing_type ? { listing_type: query.listing_type } : {}),
      ...(query.active !== undefined ? { is_active: query.active } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.ProductOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { price: 'asc' }
        : query.sort === 'price_desc'
          ? { price: 'desc' }
          : query.sort === 'name'
            ? { name: 'asc' }
            : { created_at: 'desc' };

    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('product', {
        where,
        include: {
          ...productInclude,
          marketplace: {
            select: {
              id: true,
              name: true,
              slug: true,
              logo_url: true,
              delivery_eta_minutes: true,
            },
          },
        },
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('product', { where }),
    ]);

    return paginate(data, total, query.page, query.limit);
  }

  async listAllForOwner(
    marketplaceId: string,
    user: AuthenticatedUser,
    query: ListProductsQueryDto,
  ) {
    await this.marketplaces.assertOwned(marketplaceId, user);
    return this.listForMarketplace(marketplaceId, { ...query, include_inactive: true });
  }

  private async list(base: Prisma.ProductWhereInput, query: ListProductsQueryDto) {
    const where: Prisma.ProductWhereInput = {
      ...base,
      ...(query.category_id ? { category_id: query.category_id } : {}),
      ...(query.listing_type ? { listing_type: query.listing_type } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const hasCoords = query.lat !== undefined && query.lng !== undefined;
    const distanceSort = query.sort === 'distance' && hasCoords;

    if (distanceSort) {
      const data = await this.db.findMany('product', {
        where,
        include: {
          ...productInclude,
          marketplace: {
            select: {
              id: true,
              name: true,
              slug: true,
              latitude: true,
              longitude: true,
              delivery_eta_minutes: true,
            } as any,
          },
        },
      } as any);
      const rows = (data as any[])
        .map((p) => {
          const lat = p.marketplace?.latitude;
          const lng = p.marketplace?.longitude;
          const d =
            typeof lat === 'number' && typeof lng === 'number'
              ? Number(distanceKm(query.lat!, query.lng!, lat, lng).toFixed(2))
              : null;
          return { ...p, distance_km: d };
        })
        .filter((p) =>
          query.radiusKm ? p.distance_km !== null && p.distance_km <= query.radiusKm : true,
        )
        .sort((a, b) => {
          if (a.distance_km === null && b.distance_km === null) return 0;
          if (a.distance_km === null) return 1;
          if (b.distance_km === null) return -1;
          return a.distance_km - b.distance_km || +new Date(b.created_at) - +new Date(a.created_at);
        });
      const total = rows.length;
      const paged = rows.slice(
        (query.page - 1) * query.limit,
        (query.page - 1) * query.limit + query.limit,
      );
      const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
        paged.map((p: any) => p.image_asset_id),
      );
      const resolved = paged.map((p: any) => ({
        ...p,
        image_url: (p.image_asset_id && assetMap.get(p.image_asset_id)) || p.image_url,
      }));
      return paginate(resolved as any, total, query.page, query.limit);
    }

    const orderBy: Prisma.ProductOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { price: 'asc' }
        : query.sort === 'price_desc'
          ? { price: 'desc' }
          : query.sort === 'name'
            ? { name: 'asc' }
            : { created_at: 'desc' };

    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('product', {
        where,
        include: hasCoords
          ? ({
              ...productInclude,
              marketplace: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                  latitude: true,
                  longitude: true,
                  delivery_eta_minutes: true,
                } as any,
              },
            } as any)
          : productInclude,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      } as any),
      this.db.count('product', { where }),
    ]);

    const assetMap = await this.uploads.resolvePreferredPublicUrlMap(
      data.map((p: any) => p.image_asset_id),
    );
    const resolved = (data as any[]).map((p: any) => {
      const lat = p.marketplace?.latitude;
      const lng = p.marketplace?.longitude;
      const distance_km =
        hasCoords && typeof lat === 'number' && typeof lng === 'number'
          ? Number(distanceKm(query.lat!, query.lng!, lat, lng).toFixed(2))
          : null;
      return {
        ...p,
        distance_km: hasCoords ? distance_km : undefined,
        image_url: (p.image_asset_id && assetMap.get(p.image_asset_id)) || p.image_url,
      };
    });
    return paginate(resolved as any, total, query.page, query.limit);
  }

  async getById(id: string, user?: AuthenticatedUser) {
    const product = await this.db.findOne('product', {
      where: { id },
      include: {
        category: { select: { id: true, name: true, slug: true, icon: true, emoji: true } },
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    if (!product.is_active && !user) throw new NotFoundException('Product not found');
    return {
      ...product,
      image_url: await this.uploads.resolvePreferredPublicUrl(
        (product as any).image_asset_id,
        product.image_url,
      ),
    } as any;
  }

  async create(marketplaceId: string, user: AuthenticatedUser, dto: CreateProductDto) {
    await this.marketplaces.assertOwned(marketplaceId, user);
    if (dto.category_id) await this.ensureCategoryExists(dto.category_id);

    const imageUrl = dto.image_asset_id
      ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id, user.id, user.role)
      : dto.image_url;

    const product = await this.db.create('product', {
      data: {
        marketplace_id: marketplaceId,
        name: dto.name.trim(),
        description: dto.description,
        price: dto.price,
        mrp: dto.mrp,
        weight: dto.weight,
        discount_percent: dto.discount_percent ?? this.deriveDiscount(dto.price, dto.mrp),
        currency: dto.currency ?? 'INR',
        listing_type: dto.listing_type ?? 'product',
        duration_minutes: dto.listing_type === 'service' ? (dto.duration_minutes ?? null) : null,
        delivery_eta_minutes: dto.delivery_eta_minutes ?? null,
        is_veg: dto.listing_type === 'service' ? null : (dto.is_veg ?? null),
        gst_rate_percent: dto.gst_rate_percent ?? 0,
        is_gst_exempt: dto.is_gst_exempt ?? false,
        is_reverse_charge: dto.is_reverse_charge ?? false,
        stock_quantity: dto.stock_quantity ?? 0,
        image_url: imageUrl,
        image_asset_id: dto.image_asset_id,
        image_width: dto.image_width,
        image_height: dto.image_height,
        image_bg_color: dto.image_bg_color,
        category_id: dto.category_id,
        is_active: dto.is_active ?? true,
      } as any,
      include: productInclude,
    });

    this.realtime.emitProductStock(product.marketplace_id, {
      product_id: product.id,
      stock_quantity: product.stock_quantity,
    });

    return product;
  }

  async update(id: string, user: AuthenticatedUser, dto: UpdateProductDto) {
    const product = await this.findProduct(id);
    await this.marketplaces.assertOwned(product.marketplace_id, user);
    if (dto.category_id) await this.ensureCategoryExists(dto.category_id);

    const price = dto.price ?? Number(product.price);
    const mrp = dto.mrp === undefined ? (product.mrp ? Number(product.mrp) : undefined) : dto.mrp;

    const imageUrl =
      dto.image_asset_id !== undefined
        ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id, user.id, user.role)
        : dto.image_url;

    const data: Record<string, any> = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.price !== undefined ? { price: dto.price } : {}),
      ...(dto.mrp !== undefined ? { mrp: dto.mrp } : {}),
      ...(dto.weight !== undefined ? { weight: dto.weight } : {}),
      ...(dto.discount_percent !== undefined
        ? { discount_percent: dto.discount_percent }
        : dto.price !== undefined || dto.mrp !== undefined
          ? { discount_percent: this.deriveDiscount(price, mrp) }
          : {}),
      ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
      ...(dto.listing_type !== undefined ? { listing_type: dto.listing_type } : {}),
      ...(dto.duration_minutes !== undefined
        ? { duration_minutes: dto.duration_minutes }
        : dto.listing_type === 'product'
          ? { duration_minutes: null }
          : {}),
      ...(dto.delivery_eta_minutes !== undefined
        ? { delivery_eta_minutes: dto.delivery_eta_minutes }
        : {}),
      ...(dto.is_veg !== undefined ? { is_veg: dto.is_veg } : {}),
      ...(dto.gst_rate_percent !== undefined ? { gst_rate_percent: dto.gst_rate_percent } : {}),
      ...(dto.is_gst_exempt !== undefined ? { is_gst_exempt: dto.is_gst_exempt } : {}),
      ...(dto.is_reverse_charge !== undefined ? { is_reverse_charge: dto.is_reverse_charge } : {}),
      ...(dto.stock_quantity !== undefined ? { stock_quantity: dto.stock_quantity } : {}),
      ...(imageUrl !== undefined ? { image_url: imageUrl } : {}),
      ...(dto.image_asset_id !== undefined ? { image_asset_id: dto.image_asset_id } : {}),
      ...(dto.image_width !== undefined ? { image_width: dto.image_width } : {}),
      ...(dto.image_height !== undefined ? { image_height: dto.image_height } : {}),
      ...(dto.image_bg_color !== undefined ? { image_bg_color: dto.image_bg_color } : {}),
      ...(dto.category_id !== undefined
        ? dto.category_id
          ? { category: { connect: { id: dto.category_id } } }
          : { category: { disconnect: true } }
        : {}),
      ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
    } as any;
    data.version = { increment: 1 };
    let updated: any;
    if (dto.version !== undefined) {
      const conditional = await this.db.updateMany('product', {
        where: { id, version: dto.version },
        data,
      });
      if (conditional.count === 0) {
        throw new ConflictException('Product was modified concurrently; reload and retry');
      }
      updated = await this.db.findOne('product', { where: { id }, include: productInclude });
    } else {
      updated = await this.db.updateOne('product', {
        where: { id },
        data,
        include: productInclude,
      });
    }

    if (dto.stock_quantity !== undefined) {
      this.realtime.emitProductStock(updated.marketplace_id, {
        product_id: updated.id,
        stock_quantity: updated.stock_quantity,
      });
    }

    return updated;
  }

  async updateStock(
    id: string,
    user: AuthenticatedUser,
    stockQuantity: number,
    expectedVersion?: number,
  ) {
    const product = await this.findProduct(id);
    await this.marketplaces.assertOwned(product.marketplace_id, user);

    let updated: any;
    if (expectedVersion !== undefined) {
      const conditional = await this.db.updateMany('product', {
        where: { id, version: expectedVersion },
        data: { stock_quantity: stockQuantity, version: { increment: 1 } },
      });
      if (conditional.count === 0) {
        throw new ConflictException('Product was modified concurrently; reload and retry');
      }
      updated = await this.db.findOne('product', { where: { id } });
    } else {
      updated = await this.db.updateOne('product', {
        where: { id },
        data: { stock_quantity: stockQuantity, version: { increment: 1 } },
      });
    }

    this.realtime.emitProductStock(updated.marketplace_id, {
      product_id: updated.id,
      stock_quantity: updated.stock_quantity,
    });

    return updated;
  }

  async remove(id: string, user: AuthenticatedUser) {
    const product = await this.findProduct(id);
    await this.marketplaces.assertOwned(product.marketplace_id, user);
    await this.db.deleteOne('product', { where: { id } });
    return { success: true };
  }

  private async findProduct(id: string) {
    const product = await this.db.findOne('product', { where: { id } });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private async ensureMarketplaceExists(id: string) {
    const marketplace = await this.db.findOne('marketplace', {
      where: { id },
      select: { id: true },
    });
    if (!marketplace) throw new NotFoundException('Marketplace not found');
  }

  private async ensureCategoryExists(id: string) {
    const category = await this.db.findOne('category', {
      where: { id },
      select: { id: true },
    });
    if (!category) throw new BadRequestException('Category not found');
  }

  private deriveDiscount(price: number, mrp?: number): number | undefined {
    if (!mrp || mrp <= price) return undefined;
    return Math.round(((mrp - price) / mrp) * 100);
  }
}
