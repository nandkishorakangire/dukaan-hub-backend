import { BadRequestException, Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import { DbService } from '../db/db.service';

export interface BlockedIpEntry {
  ip: string;
  reason?: string;
  blocked_by?: string;
  blocked_at: string;
}

export const IP_BLOCKLIST_SETTING_KEY = 'security_ip_blocklist';
const CACHE_TTL_MS = 30_000;

export function normalizeIp(value: string): string {
  let ip = String(value || '').trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice('::ffff:'.length);
  return ip;
}

export function getClientIp(req: any): string {
  const forwarded = req?.headers?.['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof first === 'string' && first.trim()) return normalizeIp(first.split(',')[0]);
  return normalizeIp(String(req?.ip || ''));
}

/**
 * Runtime IP blocklist persisted in app settings, so monitor operators can
 * block an abusive source IP without a redeploy. Cached in memory (30s TTL)
 * and refreshed immediately on any local block/unblock mutation.
 */
@Injectable()
export class IpBlocklistService {
  private cache: BlockedIpEntry[] | null = null;
  private cacheExpiresAt = 0;

  constructor(private readonly db: DbService) {}

  async list(force = false): Promise<BlockedIpEntry[]> {
    if (!force && this.cache && Date.now() < this.cacheExpiresAt) return this.cache;
    const rows = await this.db.findMany('appSetting', { where: { key: IP_BLOCKLIST_SETTING_KEY } }).catch(() => []);
    const row = (rows as any[])?.find((r) => r?.key === IP_BLOCKLIST_SETTING_KEY);
    this.cache = parseBlocklist(row?.value);
    this.cacheExpiresAt = Date.now() + CACHE_TTL_MS;
    return this.cache;
  }

  async isBlocked(ip: string): Promise<boolean> {
    const normalized = normalizeIp(ip);
    if (!normalized) return false;
    const entries = await this.list();
    return entries.some((e) => e.ip === normalized);
  }

  async block(ip: string, meta: { reason?: string; blockedBy?: string }): Promise<BlockedIpEntry[]> {
    const normalized = normalizeIp(ip);
    if (!isIP(normalized)) throw new BadRequestException(`Invalid IP address: ${ip}`);
    const entries = await this.list(true);
    const entry: BlockedIpEntry = {
      ip: normalized,
      reason: meta.reason?.trim().slice(0, 300) || undefined,
      blocked_by: meta.blockedBy?.trim().slice(0, 128) || undefined,
      blocked_at: new Date().toISOString(),
    };
    const next = [entry, ...entries.filter((e) => e.ip !== normalized)];
    await this.persist(next);
    return next;
  }

  async unblock(ip: string): Promise<BlockedIpEntry[]> {
    const normalized = normalizeIp(ip);
    const entries = await this.list(true);
    const next = entries.filter((e) => e.ip !== normalized);
    await this.persist(next);
    return next;
  }

  private async persist(entries: BlockedIpEntry[]): Promise<void> {
    const value = JSON.stringify(entries);
    await this.db.upsert('appSetting', {
      where: { key: IP_BLOCKLIST_SETTING_KEY },
      create: { key: IP_BLOCKLIST_SETTING_KEY, value },
      update: { value },
    });
    this.cache = entries;
    this.cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  }
}

function parseBlocklist(raw: unknown): BlockedIpEntry[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e) => e && typeof e.ip === 'string' && isIP(normalizeIp(e.ip)))
      .map((e) => ({
        ip: normalizeIp(e.ip),
        reason: typeof e.reason === 'string' ? e.reason.slice(0, 300) : undefined,
        blocked_by: typeof e.blocked_by === 'string' ? e.blocked_by.slice(0, 128) : undefined,
        blocked_at: typeof e.blocked_at === 'string' ? e.blocked_at : new Date(0).toISOString(),
      }));
  } catch {
    return [];
  }
}
