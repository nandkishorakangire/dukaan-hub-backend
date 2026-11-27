import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { AdTrackingService } from './ad-tracking.service';
import {
  CreateVideoAnalyticsEventDto,
  ListVideoAnalyticsQueryDto,
  OverviewQueryDto,
} from './dto/video-analytics.dto';

/** Demo campaign costs in cents; replace with the seller's real rate card. */
const AD_EVENT_COSTS: Record<string, { field: string; cents: number }> = {
  adImpression: { field: 'impression_count', cents: 2 },
  adComplete: { field: 'completion_count', cents: 5 },
  adClick: { field: 'click_count', cents: 10 },
};

/** Offline events may be delayed, but not far enough to skew historical reports. */
const MAX_EVENT_SKEW_MS = 30 * 24 * 60 * 60 * 1000;

const rate = (numerator: number, denominator: number) =>
  denominator > 0 ? numerator / denominator : 0;

/** Prisma's groupBy `_count` shape varies with the selection; read either form. */
const countOf = (value: unknown): number => {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && '_all' in value) {
    const nested = (value as { _all?: unknown })._all;
    return typeof nested === 'number' ? nested : 0;
  }
  return 0;
};

@Injectable()
export class VideoAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tracking: AdTrackingService,
  ) {}

  async ingest(dto: CreateVideoAnalyticsEventDto, user?: AuthenticatedUser) {
    const eventId = dto.event_id ?? randomUUID();
    const duplicate = await this.prisma.videoAnalyticsEvent.findUnique({
      where: { event_id: eventId },
    });
    // Retried/queued events must not charge an ad twice.
    if (duplicate) return duplicate;

    let occurredAt: Date | undefined;
    if (dto.occurred_at) {
      occurredAt = new Date(dto.occurred_at);
      if (
        !Number.isFinite(occurredAt.getTime()) ||
        Math.abs(Date.now() - occurredAt.getTime()) > MAX_EVENT_SKEW_MS
      ) {
        throw new BadRequestException('occurred_at must be within 30 days of now');
      }
    }

    const cost = AD_EVENT_COSTS[dto.event_name];
    const adId = this.adIdFor(dto);
    // A missing/invalid token never charges the advertiser, but the event is
    // still recorded so player analytics remain complete for older clients.
    const countersEnabled =
      Boolean(cost) &&
      this.tracking.configured() &&
      this.tracking.verify(dto.tracking_token, adId ?? '');

    let event;
    try {
      event = await this.prisma.videoAnalyticsEvent.create({
        data: {
          event_id: eventId,
          event_name: dto.event_name.trim(),
          payload: (dto.payload ?? {}) as Prisma.InputJsonValue,
          playback_id: dto.playback_id ?? null,
          source_id: dto.source_id ?? null,
          user_id: user?.id ?? null,
          ...(occurredAt ? { created_at: occurredAt } : {}),
        },
      });
    } catch (error) {
      // Two devices/queues may race with the same id; the winner owns the event.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.videoAnalyticsEvent.findUnique({
          where: { event_id: eventId },
        });
        if (existing) return existing;
      }
      throw error;
    }

    if (countersEnabled && cost && adId) {
      await this.updateAdCounters(cost, adId);
    }
    return event;
  }

  async ingestBatch(dtos: CreateVideoAnalyticsEventDto[], user?: AuthenticatedUser) {
    const results = [];
    for (const dto of dtos) {
      results.push(await this.ingest(dto, user));
    }
    return { data: results, meta: { ingested: results.length } };
  }

  async list(query: ListVideoAnalyticsQueryDto): Promise<PaginatedResult<unknown>> {
    const where: Prisma.VideoAnalyticsEventWhereInput = {
      ...(query.event_name ? { event_name: query.event_name } : {}),
      ...(query.source_id ? { source_id: query.source_id } : {}),
      ...(query.from || query.to
        ? {
            created_at: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.videoAnalyticsEvent.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.videoAnalyticsEvent.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async summary(days = 30) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const [groups, total] = await this.prisma.$transaction([
      this.prisma.videoAnalyticsEvent.groupBy({
        by: ['event_name'],
        where: { created_at: { gte: since } },
        orderBy: { event_name: 'asc' },
        _count: { _all: true },
      }),
      this.prisma.videoAnalyticsEvent.count({ where: { created_at: { gte: since } } }),
    ]);

    return {
      since: since.toISOString(),
      total,
      byEvent: groups
        .map((group) => ({ event: group.event_name, count: countOf(group._count) }))
        .sort((a, b) => b.count - a.count),
      sponsorTotals: await this.prisma.ad.aggregate({
        _sum: {
          impression_count: true,
          completion_count: true,
          click_count: true,
          spent_cents: true,
        },
      }),
    };
  }

  /**
   * Enterprise overview: one request returns every dimension the admin
   * dashboard needs. Aggregations run in Postgres so the raw event feed is not
   * pulled into application memory.
   */
  async overview(query: OverviewQueryDto) {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    const previousFrom = new Date(from.getTime() - (to.getTime() - from.getTime()));
    const source = query.source_id ?? null;

    const scopedEvents = Prisma.sql`
      FROM video_analytics_events
      WHERE created_at >= ${from} AND created_at <= ${to}
        AND (${source}::text IS NULL OR source_id = ${source})
    `;

    const [
      series,
      distribution,
      funnel,
      engagement,
      previous,
      errors,
      platforms,
      sources,
      adTotals,
    ] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          date: string;
          total: number;
          plays: number;
          ended: number;
          errors: number;
          buffers: number;
          impressions: number;
          clicks: number;
          adCompletes: number;
        }>
      >(Prisma.sql`
          SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS date,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE event_name = 'play')::int AS plays,
            COUNT(*) FILTER (WHERE event_name = 'ended')::int AS ended,
            COUNT(*) FILTER (WHERE event_name = 'error')::int AS errors,
            COUNT(*) FILTER (WHERE event_name = 'buffering' AND payload->>'buffering' = 'true')::int AS buffers,
            COUNT(*) FILTER (WHERE event_name = 'adImpression')::int AS impressions,
            COUNT(*) FILTER (WHERE event_name = 'adClick')::int AS clicks,
            COUNT(*) FILTER (WHERE event_name = 'adComplete')::int AS "adCompletes"
          ${scopedEvents}
          GROUP BY 1
          ORDER BY 1
        `),
      this.prisma.$queryRaw<Array<{ event: string; count: number }>>(Prisma.sql`
          SELECT event_name AS event, COUNT(*)::int AS count
          ${scopedEvents}
          GROUP BY 1
          ORDER BY 2 DESC
        `),
      this.prisma.$queryRaw<
        Array<{
          plays: number;
          ended: number;
          impressions: number;
          adStarts: number;
          quartile25: number;
          quartile50: number;
          quartile75: number;
          adCompletes: number;
          adSkips: number;
          clicks: number;
        }>
      >(Prisma.sql`
          SELECT
            COUNT(*) FILTER (WHERE event_name = 'play')::int AS plays,
            COUNT(*) FILTER (WHERE event_name = 'ended')::int AS ended,
            COUNT(*) FILTER (WHERE event_name = 'adImpression')::int AS impressions,
            COUNT(*) FILTER (WHERE event_name = 'adStart')::int AS "adStarts",
            COUNT(*) FILTER (WHERE event_name = 'adQuartile' AND payload->>'quartile' = '0.25')::int AS "quartile25",
            COUNT(*) FILTER (WHERE event_name = 'adQuartile' AND payload->>'quartile' = '0.5')::int AS "quartile50",
            COUNT(*) FILTER (WHERE event_name = 'adQuartile' AND payload->>'quartile' = '0.75')::int AS "quartile75",
            COUNT(*) FILTER (WHERE event_name = 'adComplete')::int AS "adCompletes",
            COUNT(*) FILTER (WHERE event_name = 'adSkip')::int AS "adSkips",
            COUNT(*) FILTER (WHERE event_name = 'adClick')::int AS clicks
          ${scopedEvents}
        `),
      this.prisma.$queryRaw<
        Array<{
          sessions: number;
          plays: number;
          pauses: number;
          seeks: number;
          qualityChanges: number;
          buffers: number;
          errors: number;
          avgWatchedSeconds: number;
          avgPlayRatio: number;
        }>
      >(Prisma.sql`
          SELECT
            COUNT(DISTINCT playback_id)::int AS sessions,
            COUNT(*) FILTER (WHERE event_name = 'play')::int AS plays,
            COUNT(*) FILTER (WHERE event_name = 'pause')::int AS pauses,
            COUNT(*) FILTER (WHERE event_name IN ('seeking', 'seeked'))::int AS seeks,
            COUNT(*) FILTER (WHERE event_name = 'qualityChanged')::int AS "qualityChanges",
            COUNT(*) FILTER (WHERE event_name = 'buffering' AND payload->>'buffering' = 'true')::int AS buffers,
            COUNT(*) FILTER (WHERE event_name = 'error')::int AS errors,
            COALESCE(
              AVG(NULLIF(payload->>'watchedSeconds', '')::float8)
                FILTER (WHERE event_name = 'adComplete'), 0
            )::float8 AS "avgWatchedSeconds",
            COALESCE(
              AVG(
                CASE WHEN NULLIF(payload->>'duration', '')::float8 > 0
                  THEN NULLIF(payload->>'currentTime', '')::float8
                       / NULLIF(payload->>'duration', '')::float8
                END
              ) FILTER (WHERE event_name = 'timeupdate'), 0
            )::float8 AS "avgPlayRatio"
          ${scopedEvents}
        `),
      this.prisma.$queryRaw<Array<{ total: number; plays: number; ended: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE event_name = 'play')::int AS plays,
            COUNT(*) FILTER (WHERE event_name = 'ended')::int AS ended
          FROM video_analytics_events
          WHERE created_at >= ${previousFrom} AND created_at < ${from}
            AND (${source}::text IS NULL OR source_id = ${source})
        `),
      this.prisma.$queryRaw<Array<{ code: string; count: number }>>(Prisma.sql`
          SELECT COALESCE(payload->'error'->>'code', payload->>'code', 'unknown') AS code,
            COUNT(*)::int AS count
          ${scopedEvents}
          AND event_name = 'error'
          GROUP BY 1
          ORDER BY 2 DESC
          LIMIT 10
        `),
      this.prisma.$queryRaw<Array<{ name: string; count: number }>>(Prisma.sql`
          SELECT COALESCE(NULLIF(payload->>'platform', ''), 'unknown') AS name,
            COUNT(*)::int AS count
          ${scopedEvents}
          GROUP BY 1
          ORDER BY 2 DESC
          LIMIT 10
        `),
      this.prisma.$queryRaw<
        Array<{
          source: string;
          events: number;
          plays: number;
          completed: number;
          errors: number;
          avgPlayRatio: number;
        }>
      >(Prisma.sql`
          SELECT COALESCE(NULLIF(source_id, ''), '(unattributed)') AS source,
            COUNT(*)::int AS events,
            COUNT(*) FILTER (WHERE event_name = 'play')::int AS plays,
            COUNT(*) FILTER (WHERE event_name = 'ended')::int AS completed,
            COUNT(*) FILTER (WHERE event_name = 'error')::int AS errors,
            COALESCE(
              AVG(
                CASE WHEN NULLIF(payload->>'duration', '')::float8 > 0
                  THEN NULLIF(payload->>'currentTime', '')::float8
                       / NULLIF(payload->>'duration', '')::float8
                END
              ) FILTER (WHERE event_name = 'timeupdate'), 0
            )::float8 AS "avgPlayRatio"
          ${scopedEvents}
          GROUP BY 1
          ORDER BY events DESC
          LIMIT 10
        `),
      this.prisma.ad.aggregate({
        _sum: {
          impression_count: true,
          completion_count: true,
          click_count: true,
          spent_cents: true,
        },
      }),
    ]);

    const f = funnel[0];
    const e = engagement[0];
    const p = previous[0];
    const totalDistribution = distribution.reduce((sum, row) => sum + row.count, 0);

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      series,
      distribution: distribution.map((row) => ({
        ...row,
        percent: totalDistribution > 0 ? row.count / totalDistribution : 0,
      })),
      funnel: {
        playback: {
          starts: f?.plays ?? 0,
          completions: f?.ended ?? 0,
          completionRate: rate(f?.ended ?? 0, f?.plays ?? 0),
        },
        advertising: {
          impressions: f?.impressions ?? 0,
          starts: f?.adStarts ?? 0,
          quartile25: f?.quartile25 ?? 0,
          quartile50: f?.quartile50 ?? 0,
          quartile75: f?.quartile75 ?? 0,
          completions: f?.adCompletes ?? 0,
          skips: f?.adSkips ?? 0,
          clicks: f?.clicks ?? 0,
          startRate: rate(f?.adStarts ?? 0, f?.impressions ?? 0),
          completionRate: rate(f?.adCompletes ?? 0, f?.adStarts ?? 0),
          skipRate: rate(f?.adSkips ?? 0, f?.adStarts ?? 0),
          ctr: rate(f?.clicks ?? 0, f?.impressions ?? 0),
        },
      },
      kpis: {
        events: series.reduce((sum, row) => sum + row.total, 0),
        previousEvents: p?.total ?? 0,
        sessions: e?.sessions ?? 0,
        plays: e?.plays ?? 0,
        previousPlays: p?.plays ?? 0,
        completions: f?.ended ?? 0,
        previousCompletions: p?.ended ?? 0,
        completionRate: rate(f?.ended ?? 0, f?.plays ?? 0),
        errorRate: rate(e?.errors ?? 0, e?.plays ?? 0),
        bufferRate: rate(e?.buffers ?? 0, e?.plays ?? 0),
        avgWatchedSeconds: e?.avgWatchedSeconds ?? 0,
        avgPlayRatio: e?.avgPlayRatio ?? 0,
        seeks: e?.seeks ?? 0,
        pauses: e?.pauses ?? 0,
        qualityChanges: e?.qualityChanges ?? 0,
      },
      errors,
      platforms,
      topSources: sources,
      sponsorTotals: adTotals._sum,
    };
  }

  /** Accepts the new top-level id and the legacy payload shape from older apps. */
  private adIdFor(dto: CreateVideoAnalyticsEventDto): string | undefined {
    const ad = dto.payload?.ad as { id?: unknown } | undefined;
    const candidate = dto.ad_id ?? ad?.id ?? dto.payload?.adId;
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
  }

  private async updateAdCounters(
    cost: { field: string; cents: number },
    adId: string,
  ) {
    try {
      await this.prisma.ad.updateMany({
        where: { id: adId },
        data: {
          [cost.field]: { increment: 1 },
          spent_cents: { increment: cost.cents },
        },
      });
    } catch {
      // Analytics ingestion must still succeed if the ad was removed meanwhile.
    }
  }
}
