import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uniqueSlug } from '../common/utils/slug';
import { DbService } from '../db/db.service';
import { UploadsService } from '../uploads/uploads.service';
import { CategoryIconMode, CreateCategoryDto } from './dto/category.dto';

const CATEGORY_ICON_MODE_KEY = 'category_icon_mode';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly db: DbService,
    private readonly uploads: UploadsService,
  ) {}

  /** Public: the admin-controlled icon mode used by all clients. */
  async getCategoryIconMode(): Promise<{ mode: CategoryIconMode }> {
    const setting = await this.db.findOne('appSetting', {
      where: { key: CATEGORY_ICON_MODE_KEY },
    });
    return { mode: setting?.value === 'icons' ? 'icons' : 'emoji' };
  }

  /** Admin-only: store the global category icon mode. */
  async setCategoryIconMode(mode: CategoryIconMode): Promise<{ mode: CategoryIconMode }> {
    await this.db.upsert('appSetting', {
      where: { key: CATEGORY_ICON_MODE_KEY },
      update: { value: mode },
      create: { key: CATEGORY_ICON_MODE_KEY, value: mode },
    });
    return { mode };
  }

  async list() {
    const categories = await this.db.findMany('category', {
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: true, children: true } } },
    });
    return Promise.all(categories.map(async (c: any) => ({ ...c, image: await this.uploads.resolvePreferredPublicUrl(c.image_asset_id, c.image) })));
  }

  async tree() {
    const categories = await this.db.findMany('category', {
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: true } } },
    });
    const resolved = await Promise.all(categories.map(async (c: any) => ({ ...c, image: await this.uploads.resolvePreferredPublicUrl(c.image_asset_id, c.image) })));
    const byParent = new Map<string | null, typeof resolved>();
    for (const category of resolved) {
      const key = (category as any).parent_id ?? null;
      const bucket = byParent.get(key) ?? [];
      bucket.push(category as any);
      byParent.set(key, bucket);
    }
    const build = (parentId: string | null): unknown[] =>
      (byParent.get(parentId) ?? []).map((category) => ({
        ...category,
        children: build((category as any).id),
      }));
    return build(null);
  }

  async getById(id: string) {
    const category = await this.db.findOne('category', { where: { id } });
    if (!category) throw new NotFoundException('Category not found');
    return { ...category, image: await this.uploads.resolvePreferredPublicUrl((category as any).image_asset_id, (category as any).image) } as any;
  }

  async create(dto: CreateCategoryDto) {
    if (dto.parent_id) {
      const parent = await this.db.findOne('category', {
        where: { id: dto.parent_id },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('Parent category not found');
    }

    const slug = await uniqueSlug(dto.slug ?? dto.name, async (candidate) => {
      const existing = await this.db.findOne('category', {
        where: { slug: candidate },
        select: { id: true },
      });
      return Boolean(existing);
    });

    const image = dto.image_asset_id ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id) : dto.image;

    return this.db.create('category', {
      data: {
        name: dto.name.trim(),
        slug,
        icon: dto.icon,
        emoji: dto.emoji,
        image,
        image_asset_id: dto.image_asset_id,
        image_width: dto.image_width,
        image_height: dto.image_height,
        deals_title: dto.deals_title?.trim() || null,
        top_picks_title: dto.top_picks_title?.trim() || null,
        savings_title: dto.savings_title?.trim() || null,
        recommended_title: dto.recommended_title?.trim() || null,
        show_in_nav: dto.show_in_nav ?? true,
        parent_id: dto.parent_id,
        sort_order: dto.sort_order ?? 0,
      } as any,
    });
  }

  async update(id: string, dto: Partial<CreateCategoryDto>) {
    await this.getById(id);
    if (dto.parent_id === id) {
      throw new BadRequestException('A category cannot be its own parent');
    }
    if (dto.parent_id) {
      const parent = await this.db.findOne('category', {
        where: { id: dto.parent_id },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('Parent category not found');
    }

    const image = dto.image_asset_id !== undefined ? await this.uploads.resolvePublicAssetUrl(dto.image_asset_id) : dto.image;

    const data: Prisma.CategoryUpdateInput = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
      ...(dto.emoji !== undefined ? { emoji: dto.emoji } : {}),
      ...(image !== undefined ? { image } : {}),
      ...(dto.image_asset_id !== undefined ? { image_asset_id: dto.image_asset_id } : {}),
      ...(dto.image_width !== undefined ? { image_width: dto.image_width } : {}),
      ...(dto.image_height !== undefined ? { image_height: dto.image_height } : {}),
      ...(dto.deals_title !== undefined ? { deals_title: dto.deals_title?.trim() || null } : {}),
      ...(dto.top_picks_title !== undefined ? { top_picks_title: dto.top_picks_title?.trim() || null } : {}),
      ...(dto.savings_title !== undefined ? { savings_title: dto.savings_title?.trim() || null } : {}),
      ...(dto.recommended_title !== undefined ? { recommended_title: dto.recommended_title?.trim() || null } : {}),
      ...(dto.show_in_nav !== undefined ? { show_in_nav: dto.show_in_nav } : {}),
      ...(dto.sort_order !== undefined ? { sort_order: dto.sort_order } : {}),
      ...(dto.parent_id !== undefined
        ? { parent: dto.parent_id ? { connect: { id: dto.parent_id } } : { disconnect: true } }
        : {}),
    } as any;

    if (dto.slug !== undefined) {
      data.slug = await uniqueSlug(dto.slug, async (candidate) => {
        const existing = await this.db.findFirst('category', {
          where: { slug: candidate, NOT: { id } },
          select: { id: true },
        });
        return Boolean(existing);
      });
    }

    return this.db.updateOne('category', { where: { id }, data });
  }

  async remove(id: string) {
    await this.getById(id);
    await this.db.deleteOne('category', { where: { id } });
    return { success: true };
  }
}
