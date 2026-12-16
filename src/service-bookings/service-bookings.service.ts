import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { DbService } from '../db/db.service';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateServiceBookingDto, UpdateServiceBookingStatusDto } from './dto/service-booking.dto';

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const bookingInclude = {
  product: { select: { id: true, name: true, image_url: true, price: true, duration_minutes: true, listing_type: true } },
  marketplace: { select: { id: true, name: true, slug: true, logo_url: true, banner_url: true, owner_id: true } },
  buyer: { select: { id: true, name: true, phone: true } },
} as const;

function expandDays(spec: string): string[] {
  const days = new Set<string>();
  for (const part of spec.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const [start, end] = token.split('-').map((s) => s.trim());
    const startIdx = DAY_ORDER.indexOf(start as (typeof DAY_ORDER)[number]);
    if (startIdx < 0) continue;
    if (!end) {
      days.add(start);
      continue;
    }
    const endIdx = DAY_ORDER.indexOf(end as (typeof DAY_ORDER)[number]);
    if (endIdx < 0) continue;
    let i = startIdx;
    // Walk forward, wrapping Fri->Mon style ranges.
    for (let guard = 0; guard < 8; guard++) {
      days.add(DAY_ORDER[i]);
      if (i === endIdx) break;
      i = (i + 1) % DAY_ORDER.length;
    }
  }
  return [...days];
}

function parseTimeToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

@Injectable()
export class ServiceBookingsService {
  constructor(
    private readonly db: DbService,
    private readonly marketplaces: MarketplacesService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Merged-format booking number, mirroring OrdersService.buildOrderNumber:
   * [status][H][S][U][B][seller tag]-YYYYMMDD(scheduled)-<date hex6>-<seq>.
   * Status: N pending, C confirmed, D completed, X cancelled. Location is
   * always H (home service), delivery slot S, payment U (unpaid — bookings
   * don’t collect payment), method B (booking). Sequence is per seller per
   * scheduled year. Regenerated on confirm/complete; date/hex/seq stay fixed.
   */
  private buildBookingNumber(
    fields: { status: string; marketplaceName: string; scheduledAt: Date },
    sequence: number,
  ): string {
    const statusMap: Record<string, string> = {
      pending: 'N',
      confirmed: 'C',
      completed: 'D',
      cancelled: 'X',
    };
    const tag =
      fields.marketplaceName
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'S';
    const pad = (n: number) => String(n).padStart(2, '0');
    const d = fields.scheduledAt;
    const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    let hash = 5381;
    for (const ch of datePart) hash = ((hash << 5) + hash + ch.charCodeAt(0)) >>> 0;
    const hex6 = hash.toString(16).toUpperCase().padStart(8, '0').slice(-6);
    return `${statusMap[fields.status] ?? 'N'}HSUB${tag}-${datePart}-${hex6}-${sequence}`;
  }

  private async bookingSequence(marketplaceId: string, scheduledAt: Date, includeSelf: boolean) {
    const start = new Date(scheduledAt.getFullYear(), 0, 1);
    const end = new Date(scheduledAt.getFullYear() + 1, 0, 1);
    const count = await this.db.count('serviceBooking', {
      where: {
        marketplace_id: marketplaceId,
        scheduled_at: { gte: start, lt: end, lte: scheduledAt },
      },
    });
    return includeSelf ? Math.max(1, count) : count + 1;
  }

  /** Recompute the booking number from current status (same date/hex/sequence). */
  async refreshBookingNumber(bookingId: string): Promise<any> {
    const booking = await this.db.findOne('serviceBooking', {
      where: { id: bookingId },
      include: bookingInclude,
    });
    if (!booking) return booking;
    const scheduledAt = new Date(booking.scheduled_at);
    const seq = await this.bookingSequence(booking.marketplace_id, scheduledAt, true);
    const next = this.buildBookingNumber(
      {
        status: booking.status,
        marketplaceName: booking.marketplace?.name ?? '',
        scheduledAt,
      },
      seq,
    );
    if (next === booking.booking_number) return booking;
    try {
      return await this.db.updateOne('serviceBooking', {
        where: { id: booking.id },
        data: { booking_number: next },
        include: bookingInclude,
      });
    } catch {
      return booking;
    }
  }

  private emitUpdate(booking: any) {
    this.realtime.emitServiceBookingUpdate({
      id: booking.id,
      marketplace_id: booking.marketplace_id,
      buyer_id: booking.buyer_id,
      owner_id: booking.marketplace?.owner_id ?? null,
      product_id: booking.product_id,
      status: booking.status,
    });
  }

  private openingWindow(marketplace: any, date: Date) {
    const timings: any[] = Array.isArray(marketplace?.timings) ? marketplace.timings : [];
    const weekday = DAY_ORDER[(date.getDay() + 6) % 7];
    for (const entry of timings) {
      if (!entry?.day || !expandDays(String(entry.day)).includes(weekday)) continue;
      const open = parseTimeToMinutes(String(entry.open ?? ''));
      const close = parseTimeToMinutes(String(entry.close ?? ''));
      if (open === null || close === null) continue;
      return { open, close };
    }
    return null;
  }

  async create(user: AuthenticatedUser, dto: CreateServiceBookingDto) {
    const product = await this.db.findOne('product', {
      where: { id: dto.product_id },
      include: { marketplace: true },
    });
    if (!product) throw new NotFoundException('Service not found');
    if (product.listing_type !== 'service' || !product.is_active) {
      throw new BadRequestException('This listing cannot be booked as a service');
    }

    const start = new Date(dto.scheduled_at);
    if (Number.isNaN(start.getTime())) throw new BadRequestException('Invalid scheduled_at');
    if (start.getTime() <= Date.now()) {
      throw new BadRequestException('scheduled_at must be in the future');
    }

    // Serialize booking creation per product: lock the product row, then
    // re-read it and run the conflict check + insert in one transaction so
    // concurrent requests cannot double-book the same slot.
    const booking = await this.db.transaction(async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "products" WHERE id = ${product.id} FOR UPDATE`;
      }
      const fresh = (await tx.product.findUnique({
        where: { id: product.id },
        include: { marketplace: true },
      })) ?? product;
      if (fresh.listing_type !== 'service' || !fresh.is_active) {
        throw new BadRequestException('This listing cannot be booked as a service');
      }

      const duration = fresh.duration_minutes ?? 60;
      const ends = new Date(start.getTime() + duration * 60_000);

      const win = this.openingWindow(fresh.marketplace, start);
      if (!win) throw new BadRequestException('The provider is closed on that day');
      const startMinutes = start.getHours() * 60 + start.getMinutes();
      if (startMinutes < win.open || startMinutes + duration > win.close) {
        throw new BadRequestException('Selected time is outside opening hours');
      }

      const conflicts = await tx.serviceBooking.findMany({
        where: {
          product_id: fresh.id,
          status: { in: ['pending', 'confirmed'] },
          scheduled_at: { lt: ends },
          ends_at: { gt: start },
        },
        select: { id: true },
      });
      if (conflicts.length) {
        throw new ConflictException('That time slot is already booked');
      }

      const yearStart = new Date(start.getFullYear(), 0, 1);
      const yearEnd = new Date(start.getFullYear() + 1, 0, 1);
      const sequence =
        (await tx.serviceBooking.count({
          where: {
            marketplace_id: fresh.marketplace_id,
            scheduled_at: { gte: yearStart, lt: yearEnd, lte: start },
          },
        })) + 1;
      const bookingNumber = this.buildBookingNumber(
        { status: 'pending', marketplaceName: fresh.marketplace?.name ?? '', scheduledAt: start },
        sequence,
      );
      return tx.serviceBooking.create({
        data: {
          booking_number: bookingNumber,
          product_id: fresh.id,
          marketplace_id: fresh.marketplace_id,
          buyer_id: user.id,
          scheduled_at: start,
          ends_at: ends,
          duration_minutes: duration,
          price: fresh.price,
          status: 'pending',
          notes: dto.notes?.trim() || null,
        },
        include: bookingInclude,
      });
    });
    this.emitUpdate(booking);
    return booking;
  }

  async listAllAdmin(query: { status?: string; marketplace_id?: string }) {
    return this.db.findMany('serviceBooking', {
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.marketplace_id ? { marketplace_id: query.marketplace_id } : {}),
      },
      include: bookingInclude,
      orderBy: { scheduled_at: 'desc' },
      take: 200,
    });
  }

  async getByIdForUser(id: string, user: AuthenticatedUser) {
    const booking = await this.db.findOne('serviceBooking', {
      where: { id },
      include: bookingInclude,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.buyer_id === user.id) return booking;
    const isAdminUser =
      (user.roles ?? []).includes('admin' as never) || (user as any).role === 'admin';
    if (isAdminUser) return booking;
    await this.marketplaces.assertOwned(booking.marketplace_id, user);
    return booking;
  }

  async listMine(user: AuthenticatedUser) {
    return this.db.findMany('serviceBooking', {
      where: { buyer_id: user.id },
      include: bookingInclude,
      orderBy: { scheduled_at: 'desc' },
    });
  }

  async listForMarketplace(marketplaceId: string, user: AuthenticatedUser) {
    await this.marketplaces.assertOwned(marketplaceId, user);
    return this.db.findMany('serviceBooking', {
      where: { marketplace_id: marketplaceId },
      include: bookingInclude,
      orderBy: { scheduled_at: 'asc' },
    });
  }

  async updateStatus(id: string, user: AuthenticatedUser, dto: UpdateServiceBookingStatusDto) {
    const booking = await this.db.findOne('serviceBooking', {
      where: { id },
      include: bookingInclude,
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const isBuyer = booking.buyer_id === user.id;
    let isVendor = false;
    if (!isBuyer) {
      try {
        await this.marketplaces.assertOwned(booking.marketplace_id, user);
        isVendor = true;
      } catch {
        isVendor = false;
      }
    }
    if (!isBuyer && !isVendor) throw new ForbiddenException('You cannot update this booking');

    const allowed: Record<string, string[]> = {
      pending: ['confirmed', 'cancelled'],
      confirmed: ['completed', 'cancelled'],
      completed: [],
      cancelled: [],
    };
    if (isBuyer && dto.status !== 'cancelled') {
      throw new ForbiddenException('Buyers can only cancel their booking');
    }
    if (!(allowed[booking.status] ?? []).includes(dto.status)) {
      throw new BadRequestException(`Cannot move a ${booking.status} booking to ${dto.status}`);
    }

    let updated = await this.db.transaction(async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "service_bookings" WHERE id = ${id} FOR UPDATE`;
      }
      const conditional = await tx.serviceBooking.updateMany({
        where: { id, status: booking.status },
        data: { status: dto.status },
      });
      if (conditional.count === 0) {
        throw new ConflictException('Booking status changed concurrently');
      }
      return tx.serviceBooking.findUnique({ where: { id }, include: bookingInclude });
    });
    if (!updated) throw new NotFoundException('Booking not found');
    if (dto.status === 'confirmed' || dto.status === 'completed') {
      updated = await this.refreshBookingNumber(id);
    }
    this.emitUpdate(updated);
    return updated;
  }
}
