import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { AuditService } from './audit.service';
import { requestContext } from '../common/request-context';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SINGULAR: Record<string, string> = {
  addresses: 'address',
  categories: 'category',
  marketplaces: 'marketplace',
  users: 'user',
  orders: 'order',
  payments: 'payment',
  products: 'product',
  coupons: 'coupon',
  disputes: 'dispute',
  refunds: 'refund',
  ads: 'ad',
  pages: 'page',
  notifications: 'notification',
  uploads: 'upload',
  jobs: 'job',
  settings: 'setting',
  conversations: 'conversation',
  sessions: 'session',
  webhooks: 'webhook',
  'audit-logs': 'audit_log',
  'payment-methods': 'payment_method',
  'section-slots': 'section_slot',
  'service-bookings': 'service_booking',
  'feature-permissions': 'feature_permission',
  'app-releases': 'app_release',
  'client-policy': 'client_policy',
  'video-analytics': 'video_analytics',
  'test-streams': 'test_stream',
};

export function singularizeActivityResource(segment: string): string {
  const s = segment.toLowerCase();
  if (SINGULAR[s]) return SINGULAR[s];
  if (s.endsWith('ies') && s.length > 3) return `${s.slice(0, -3)}y`;
  if (s.endsWith('sses')) return s.slice(0, -2);
  if (s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
  return s;
}

export function looksLikeActivityId(segment: string): boolean {
  if (UUID_RE.test(segment)) return true;
  if (/^\d+$/.test(segment)) return true;
  return segment.length >= 8 && /[0-9]/.test(segment) && /^[A-Za-z0-9._-]+$/.test(segment);
}

export function shouldRecordActivity(method: string, rawPath: string): boolean {
  const m = method.toUpperCase();
  if (m === 'OPTIONS') return false;
  const p = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const inScope = p.startsWith('/api/') || p.startsWith('/webhooks/') || p.startsWith('/internal/');
  if (!inScope) return false;
  const isMonitorPath = p.includes('/monitor/') || p.endsWith('/monitor');
  if (isMonitorPath && (m === 'GET' || m === 'HEAD')) return false;
  return true;
}

export interface DerivedActivity {
  action: string;
  entityType: string;
  entityId?: string;
}

export function deriveActivity(
  method: string,
  rawPath: string,
  params?: Record<string, unknown>,
): DerivedActivity {
  const m = method.toUpperCase();
  const segments: string[] = rawPath.split('?')[0].split('/').filter(Boolean);

  if (segments[0] === 'api' && segments[1] === 'v1') segments.splice(0, 2);
  else if (segments[0] === 'webhooks' && segments[1] === 'v1') segments.splice(0, 2);
  else if (segments[0] === 'internal' && segments[1] === 'v1') segments.splice(0, 2);
  else return { action: `http.${m.toLowerCase()}`, entityType: 'api' };

  const parts: string[] = [...segments];
  while (parts.length > 1 && (parts[0] === 'admin' || parts[0] === 'public')) {
    parts.shift();
  }

  const resource = parts.shift() ?? 'api';
  const entityType = singularizeActivityResource(resource);
  const rest = [...parts];

  let entityId: string | undefined;
  if (rest.length && looksLikeActivityId(rest[0])) {
    entityId = rest.shift();
  } else if (params) {
    for (const value of Object.values(params)) {
      if (typeof value === 'string' && looksLikeActivityId(value)) {
        entityId = value;
        break;
      }
    }
  }

  const operationSegments = rest
    .map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''))
    .filter(Boolean);
  let operation: string;
  if (operationSegments.length) {
    operation = operationSegments.join('_');
  } else if (m === 'GET' || m === 'HEAD') {
    operation = entityId ? 'read_detail' : 'read';
  } else if (m === 'POST') {
    operation = 'create';
  } else if (m === 'DELETE') {
    operation = 'delete';
  } else {
    operation = 'update';
  }

  return { action: `${entityType}.${operation}`, entityType, entityId };
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    (timer as unknown as { unref?: () => void }).unref?.();
  });
}

/**
 * Records every in-scope API request (including guard/validation failures) to
 * the persistent audit log. Explicit handler/service audit entries set
 * `auditLogged` on the request context and take precedence (no duplicate).
 * The insert is awaited before the response ends (bounded by a timeout) so
 * the trail is not lost on short-lived serverless instances.
 */
@Injectable()
export class ActivityAuditMiddleware implements NestMiddleware {
  private readonly logger = new Logger(ActivityAuditMiddleware.name);

  constructor(private readonly audit: AuditService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const method = (req.method || 'GET').toUpperCase();
    const rawPath = (req.originalUrl || req.url || '').split('?')[0];
    if (!shouldRecordActivity(method, rawPath)) {
      next();
      return;
    }

    const started = Date.now();
    let recorded = false;
    let ended = false;

    const record = async (): Promise<void> => {
      if (recorded) return;
      recorded = true;
      if (requestContext.getStore()?.auditLogged) return;
      await this.writeActivity(req, res, method, rawPath, started).catch((err) => {
        this.logger.warn(
          `Activity audit failed for ${method} ${rawPath}: ${String((err as Error)?.message || err).slice(0, 300)}`,
        );
      });
    };

    const originalEnd = res.end.bind(res);
    (res as unknown as { end: (...args: unknown[]) => Response }).end = (...args: unknown[]) => {
      if (ended) return originalEnd(...(args as []));
      ended = true;
      void (async () => {
        try {
          await Promise.race([record(), delay(2000)]);
        } catch {
          // writeActivity already logs failures; never block the response on the trail.
        }
        return originalEnd(...(args as []));
      })();
      return res;
    };

    res.on('close', () => {
      if (!ended) void record();
    });

    next();
  }

  private async writeActivity(
    req: Request,
    res: Response,
    method: string,
    rawPath: string,
    started: number,
  ): Promise<void> {
    const derived = deriveActivity(method, rawPath, req.params as Record<string, unknown> | undefined);
    const user: any = (req as any).user ?? (req as any).monitorUser;
    const rawActorId = user?.id ?? user?.sub;
    const actorId = rawActorId && UUID_RE.test(String(rawActorId)) ? String(rawActorId) : null;
    const actorType: string =
      user?.role ??
      user?.roles?.[0] ??
      (derived.entityType === 'webhook' || rawPath.startsWith('/internal/') ? 'system' : 'anonymous');

    const params = (req.params || {}) as Record<string, unknown>;
    const safeParams: Record<string, string> = {};
    for (const [key, value] of Object.entries(params).slice(0, 20)) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        safeParams[key] = truncate(String(value), 128);
      }
    }

    const body: any = (req as any).body;
    const bodyIsPlainObject = !!body && typeof body === 'object' && !Array.isArray(body) && !Buffer.isBuffer(body);
    const routePath = (req as any).route?.path;

    const details: Record<string, unknown> = {
      activity_source: 'http_request',
      method,
      path: truncate(rawPath, 200),
      status_code: res.statusCode,
      outcome: res.statusCode < 400 ? 'success' : 'failure',
      duration_ms: Date.now() - started,
      query_keys: Object.keys((req.query || {}) as object).slice(0, 50),
    };
    if (typeof routePath === 'string' && routePath) details.route = truncate(routePath, 200);
    if (Object.keys(safeParams).length) details.params = safeParams;
    if (bodyIsPlainObject) details.body_keys = Object.keys(body).slice(0, 50);
    else if (body !== undefined) details.body_type = Array.isArray(body) ? 'array' : typeof body;
    if (req.ip) details.ip = truncate(String(req.ip), 128);
    const userAgent = req.headers?.['user-agent'];
    if (typeof userAgent === 'string' && userAgent) details.user_agent = truncate(userAgent, 200);
    if (rawActorId && !actorId) details.actor_ref = truncate(String(rawActorId), 128);

    await this.audit.log({
      actorId,
      actorName: user?.name,
      actorType,
      source: rawPath.startsWith('/webhooks/')
        ? 'webhook'
        : rawPath.startsWith('/internal/')
          ? 'internal'
          : 'api',
      action: derived.action,
      entityType: derived.entityType,
      entityId: derived.entityId,
      details: details as any,
    });
  }
}
