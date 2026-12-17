import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DbService } from '../db/db.service';
import { CampaignEventDto } from './dto/create-campaign-event.dto';
import { CreateCampaignLinkDto } from './dto/campaign-link.dto';

type AuthAttributionInput = {
  anon_id?: string;
  session_id?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  landing_path?: string;
  referrer?: string;
  platform?: string;
  app_version?: string;
};

function clean(value?: string | null, max = 200): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  return v.slice(0, max);
}

function slug(value: string, max = 80) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);
}

@Injectable()
export class CampaignsService {
  constructor(private readonly db: DbService) {}

  normalize(dto: CampaignEventDto) {
    return {
      campaign_link_id: null,
      anon_id: clean(dto.anon_id, 100),
      session_id: clean(dto.session_id, 100),
      event_type: dto.event_type,
      utm_source: clean(dto.utm_source, 120),
      utm_medium: clean(dto.utm_medium, 120),
      utm_campaign: clean(dto.utm_campaign, 200),
      utm_term: clean(dto.utm_term, 200),
      utm_content: clean(dto.utm_content, 200),
      landing_path: clean(dto.landing_path, 500),
      referrer: clean(dto.referrer, 500),
      platform: clean(dto.platform, 40),
      app_version: clean(dto.app_version, 60),
      marketplace_id: clean(dto.marketplace_id, 100),
      order_id: clean(dto.order_id, 100),
      metadata: dto.metadata ?? undefined,
    };
  }

  hasAttribution(dto: CampaignEventDto | AuthAttributionInput) {
    return Boolean(
      clean(dto.utm_source, 120) ||
        clean(dto.utm_medium, 120) ||
        clean(dto.utm_campaign, 120) ||
        clean(dto.utm_term, 200) ||
        clean(dto.utm_content, 200),
    );
  }

  async recordEvents(events: CampaignEventDto[], userId?: string | null) {
    if (!events.length) return { accepted: 0 };
    const normalized = events.slice(0, 50).map((e) => ({ ...this.normalize(e), user_id: userId ?? null }));

    const data: any[] = [];
    for (const row of normalized) {
      // Server-side dedupe for landing: one per anon+session+campaign.
      if (row.event_type === 'landing' && row.anon_id && row.session_id) {
        const existing = await this.db.findOne('campaignEvent', {
          where: {
            event_type: 'landing',
            anon_id: row.anon_id,
            session_id: row.session_id,
            utm_campaign: row.utm_campaign ?? null,
            utm_source: row.utm_source ?? null,
          },
          select: { id: true },
        });
        if (existing) continue;
      }
      data.push(row);
    }

    if (!data.length) return { accepted: 0, deduped: true };
    const result = await this.db.createMany('campaignEvent', data);
    return { accepted: result?.count ?? data.length };
  }

  async recordAuthEvent(
    eventType: 'signup' | 'login',
    userId: string,
    attribution?: AuthAttributionInput,
  ) {
    if (!attribution) return;
    if (!this.hasAttribution(attribution) && !clean(attribution.anon_id, 100)) return;

    const anonId = clean(attribution.anon_id, 100);
    await this.db.create('campaignEvent', {
      data: {
        anon_id: anonId,
        user_id: userId,
        session_id: clean(attribution.session_id, 100),
        event_type: eventType,
        utm_source: clean(attribution.utm_source, 120),
        utm_medium: clean(attribution.utm_medium, 120),
        utm_campaign: clean(attribution.utm_campaign, 200),
        utm_term: clean(attribution.utm_term, 200),
        utm_content: clean(attribution.utm_content, 200),
        landing_path: clean(attribution.landing_path, 500),
        referrer: clean(attribution.referrer, 500),
        platform: clean(attribution.platform, 40),
        app_version: clean(attribution.app_version, 60),
      },
    });

    // Claim earlier anonymous events for this anon_id (first-touch continuity).
    if (anonId) {
      await this.db.updateMany('campaignEvent', {
        where: { anon_id: anonId, user_id: null },
        data: { user_id: userId },
      });
    }
  }

  private makeCode(dto: CreateCampaignLinkDto) {
    const base = slug(dto.code || dto.utm_campaign || dto.name || 'campaign', 50);
    const suffix = createHash('sha1')
      .update(`${dto.name}|${dto.destination_path}|${Date.now()}|${Math.random()}`)
      .digest('hex')
      .slice(0, 6);
    return `${base || 'campaign'}-${suffix}`;
  }

  buildTrackedUrl(link: {
    destination_path: string;
    utm_source?: string | null;
    utm_medium?: string | null;
    utm_campaign?: string | null;
    utm_term?: string | null;
    utm_content?: string | null;
  }) {
    const dest = link.destination_path.startsWith('/') ? link.destination_path : `/${link.destination_path}`;
    const [path, hash = ''] = dest.split('#');
    const [pathname, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    const pairs: Array<[string, string | null | undefined]> = [
      ['utm_source', link.utm_source],
      ['utm_medium', link.utm_medium],
      ['utm_campaign', link.utm_campaign],
      ['utm_term', link.utm_term],
      ['utm_content', link.utm_content],
    ];
    for (const [k, v] of pairs) {
      const cleaned = clean(v, 200);
      if (cleaned) params.set(k, cleaned);
    }
    const qs = params.toString();
    return `${pathname}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`;
  }

  async createLink(dto: CreateCampaignLinkDto, createdBy?: string | null) {
    const code = this.makeCode(dto);
    const data = {
      code,
      name: dto.name.trim(),
      destination_path: dto.destination_path.trim(),
      utm_source: clean(dto.utm_source, 120),
      utm_medium: clean(dto.utm_medium, 120),
      utm_campaign: clean(dto.utm_campaign, 200),
      utm_term: clean(dto.utm_term, 200),
      utm_content: clean(dto.utm_content, 200),
      is_active: dto.is_active ?? true,
      created_by: createdBy ?? null,
    };
    const link = await this.db.create('campaignLink', { data });
    return { ...link, tracked_url: this.buildTrackedUrl(link) };
  }

  async listLinks() {
    const links = await this.db.findMany('campaignLink', { orderBy: { created_at: 'desc' }, take: 200 });
    return (links as any[]).map((link) => ({ ...link, tracked_url: this.buildTrackedUrl(link) }));
  }

  async resolveLink(code: string) {
    const link = await this.db.findOne('campaignLink', { where: { code } });
    if (!link || !(link as any).is_active) throw new NotFoundException('Campaign link not found');
    return { ...(link as any), tracked_url: this.buildTrackedUrl(link as any) };
  }

  async report(days = 30) {
    const since = new Date(Date.now() - Math.max(1, Math.min(days, 365)) * 24 * 60 * 60 * 1000);

    // DB-side grouping for event counts (no row-fetch cap).
    const grouped = await this.db.groupBy('campaignEvent', {
      by: ['utm_source', 'utm_medium', 'utm_campaign', 'event_type'],
      where: { created_at: { gte: since } },
      _count: { _all: true },
    });

    const byKey = new Map<string, any>();
    let totalEvents = 0;
    for (const row of grouped as any[]) {
      const source = row.utm_source || '(direct)';
      const medium = row.utm_medium || '(none)';
      const campaign = row.utm_campaign || '(none)';
      const key = `${source}||${medium}||${campaign}`;
      const item = byKey.get(key) || {
        utm_source: source,
        utm_medium: medium,
        utm_campaign: campaign,
        landing: 0,
        app_download_click: 0,
        signup: 0,
        login: 0,
        order_placed: 0,
        revenue: 0,
        total: 0,
      };
      const count = Number(row._count?._all ?? 0);
      item.total += count;
      totalEvents += count;
      if (item[row.event_type] !== undefined) item[row.event_type] += count;
      byKey.set(key, item);
    }

    // Revenue reconciliation in SQL: prefer actual order total when linked.
    const revenueRows = await this.db.$queryRawUnsafe<any[]>(
      `
      SELECT
        COALESCE(ce.utm_source, '(direct)') AS utm_source,
        COALESCE(ce.utm_medium, '(none)') AS utm_medium,
        COALESCE(ce.utm_campaign, '(none)') AS utm_campaign,
        COALESCE(SUM(COALESCE(o.total, NULLIF(ce.metadata->>'total', '')::numeric, 0)), 0) AS revenue
      FROM campaign_events ce
      LEFT JOIN orders o ON o.id = ce.order_id
      WHERE ce.created_at >= $1 AND ce.event_type = 'order_placed'
      GROUP BY 1, 2, 3
      `,
      since,
    );

    for (const row of revenueRows as any[]) {
      const key = `${row.utm_source || '(direct)'}||${row.utm_medium || '(none)'}||${row.utm_campaign || '(none)'}`;
      const item = byKey.get(key);
      if (!item) continue;
      item.revenue = Number(row.revenue ?? 0);
    }

    const summary = Array.from(byKey.values()).sort((a, b) => b.total - a.total);
    const revenue = summary.reduce((sum, r) => sum + (Number(r.revenue) || 0), 0);
    return { since, days, totals: { events: totalEvents, campaigns: summary.length, revenue }, rows: summary };
  }
}
