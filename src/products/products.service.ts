import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paginate } from '../common/dto/pagination.dto';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { UploadsService } from '../uploads/uploads.service';
import {
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/product.dto';

const productInclude = {
  category: { select: { id: true, name: true, slug: true, icon: true, emoji: true } },
} satisfies Prisma.ProductInclude;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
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

    const [data, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: {
          ...productInclude,
          marketplace: { select: { id: true, name: true, slug: true, logo_url: true } },
        },
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.product.count({ where }),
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

  private async list(
    base: Prisma.ProductWhereInput,
    query: ListProductsQueryDto,
  ) {
    const where: Prisma.ProductWhereInput = {
      ...base,
      ...(query.category_id ? { category_id: query.category_id } : {}),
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

    const [data, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: productInclude,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    const assetMap = await this.uploads.resolvePreferredPublicUrlMap(data.map((p: any) => p.image_asset_id));
    const resolved = data.map((p: any) => ({
      ...p,
      image_url: (p.image_asset_id && assetMap.get(p.image_asset_id)) || p.image_url,
    }));
    return paginate(resolved as any, total, query.page, query.limit);
  }

  async getById(id: string, user?: AuthenticatedUser) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { category: { select: { id: true, name: true, slug: true, icon: true, emoji: true } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    if (!product.is_active && !user) throw new NotFoundException('Product not found');
    return { ...product, image_url: await this.uploads.resolvePreferredPublicUrl((product as any).image_asset_id, product.image_url) } as any;
  }

  async create(marketplaceId: string, user: AuthenticatedUser, dto: CreateProductDto) {
    await this.marketplaces.assertOwned(marketplaceId, user);
    if (dto.category_id) await this.ensureCategoryExists(dto.category_id);

    const imageUrl = dto.image_asset_id ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id, user.id, user.role) : dto.image_url;

    const product = await this.prisma.product.create({
      data: {
        marketplace_id: marketplaceId,
        name: dto.name.trim(),
        description: dto.description,
        price: dto.price,
        mrp: dto.mrp,
        weight: dto.weight,
        discount_percent: dto.discount_percent ?? this.deriveDiscount(dto.price, dto.mrp),
        currency: dto.currency ?? 'INR',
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

    const imageUrl = dto.image_asset_id !== undefined ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id, user.id, user.role) : dto.image_url;

    const updated = await this.prisma.product.update({
      where: { id },
      data: {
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
      } as any,
      include: productInclude,
    });

    if (dto.stock_quantity !== undefined) {
      this.realtime.emitProductStock(updated.marketplace_id, {
        product_id: updated.id,
        stock_quantity: updated.stock_quantity,
      });
    }

    return updated;
  }

  async updateStock(id: string, user: AuthenticatedUser, stockQuantity: number) {
    const product = await this.findProduct(id);
    await this.marketplaces.assertOwned(product.marketplace_id, user);

    const updated = await this.prisma.product.update({
      where: { id },
      data: { stock_quantity: stockQuantity },
    });

    this.realtime.emitProductStock(updated.marketplace_id, {
      product_id: updated.id,
      stock_quantity: updated.stock_quantity,
    });

    return updated;
  }

  async remove(id: string, user: AuthenticatedUser) {
    const product = await this.findProduct(id);
    await this.marketplaces.assertOwned(product.marketplace_id, user);
    await this.prisma.product.delete({ where: { id } });
    return { success: true };
  }

  private async findProduct(id: string) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private async ensureMarketplaceExists(id: string) {
    const marketplace = await this.prisma.marketplace.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!marketplace) throw new NotFoundException('Marketplace not found');
  }

  private async ensureCategoryExists(id: string) {
    const category = await this.prisma.category.findUnique({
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
