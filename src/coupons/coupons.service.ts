import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { calculateCouponDiscount } from '../orders/order-pricing';
import { CreateCouponDto, ListCouponsQueryDto, UpdateCouponDto } from './dto/coupon.dto';

function toNumber(value: Prisma.Decimal | number | null | undefined) {
  if (value == null) return null;
  return Number(value);
}

function serializeCoupon(coupon: any) {
  return {
    id: coupon.id,
    code: coupon.code,
    title: coupon.title,
    description: coupon.description,
    type: coupon.type,
    value: Number(coupon.value),
    max_discount: toNumber(coupon.max_discount),
    min_order: Number(coupon.min_order),
    is_active: coupon.is_active,
    starts_at: coupon.starts_at,
    ends_at: coupon.ends_at,
    created_at: coupon.created_at,
    updated_at: coupon.updated_at,
  };
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Currently running coupons, optionally priced against a checkout subtotal. */
  async list(query: ListCouponsQueryDto) {
    const now = new Date();
    const coupons = await this.prisma.coupon.findMany({
      where: {
        is_active: true,
        AND: [
          { OR: [{ starts_at: null }, { starts_at: { lte: now } }] },
          { OR: [{ ends_at: null }, { ends_at: { gte: now } }] },
        ],
      },
      orderBy: [{ min_order: 'asc' }, { value: 'desc' }],
    });

    return coupons.map((coupon) => {
      const base = {
        type: coupon.type,
        value: Number(coupon.value),
        max_discount: coupon.max_discount != null ? Number(coupon.max_discount) : null,
        min_order: Number(coupon.min_order),
      };
      const discount =
        query.subtotal != null ? calculateCouponDiscount(query.subtotal, base) : null;

      return {
        id: coupon.id,
        code: coupon.code,
        title: coupon.title,
        description: coupon.description,
        ...base,
        starts_at: coupon.starts_at,
        ends_at: coupon.ends_at,
        discount,
        applicable:
          query.subtotal != null
            ? discount != null && discount > 0
            : Number(coupon.min_order) <= 0,
      };
    });
  }

  async listAll() {
    const coupons = await this.prisma.coupon.findMany({
      orderBy: [{ created_at: 'desc' }],
    });
    return coupons.map(serializeCoupon);
  }

  async getById(id: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id } });
    if (!coupon) throw new NotFoundException('Coupon not found');
    return serializeCoupon(coupon);
  }

  async create(dto: CreateCouponDto) {
    const coupon = await this.prisma.coupon.create({
      data: {
        code: dto.code.trim().toUpperCase(),
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        type: dto.type,
        value: dto.value,
        max_discount: dto.max_discount ?? null,
        min_order: dto.min_order ?? 0,
        is_active: dto.is_active ?? true,
        starts_at: dto.starts_at ? new Date(dto.starts_at) : null,
        ends_at: dto.ends_at ? new Date(dto.ends_at) : null,
      },
    });
    return serializeCoupon(coupon);
  }

  async update(id: string, dto: UpdateCouponDto) {
    await this.getById(id);
    const data: Prisma.CouponUpdateInput = {};
    if (dto.code !== undefined) data.code = dto.code.trim().toUpperCase();
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.value !== undefined) data.value = dto.value;
    if (dto.max_discount !== undefined) data.max_discount = dto.max_discount ?? null;
    if (dto.min_order !== undefined) data.min_order = dto.min_order ?? 0;
    if (dto.is_active !== undefined) data.is_active = dto.is_active;
    if (dto.starts_at !== undefined) data.starts_at = dto.starts_at ? new Date(dto.starts_at) : null;
    if (dto.ends_at !== undefined) data.ends_at = dto.ends_at ? new Date(dto.ends_at) : null;

    const coupon = await this.prisma.coupon.update({ where: { id }, data });
    return serializeCoupon(coupon);
  }

  async remove(id: string) {
    await this.getById(id);
    await this.prisma.coupon.delete({ where: { id } });
    return { deleted: true };
  }
}
