import { Injectable, Logger } from '@nestjs/common';
import { Counter, register } from 'prom-client';
import { currentRequestId } from '../request-context';
import { emitTelemetryLog } from '../../telemetry/telemetry';

/** Prometheus counter so Grafana/Datadog can alert on API failures. */
const apiErrorCounter =
  (register.getSingleMetric('api_errors_total') as
    | Counter<'status' | 'path' | 'error_name'>
    | undefined) ??
  new Counter({
    name: 'api_errors_total',
    help: 'API responses with a 4xx/5xx status, labelled by route and error.',
    labelNames: ['status', 'path', 'error_name'],
    registers: [register],
  });

/** Collapses ids so the path label stays bounded. */
function metricPath(path: string): string {
  return (path.split('?')[0] ?? path)
    .replace(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi,
      '/:id',
    )
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .slice(0, 120);
}

export interface ApiErrorRecord {
  at: string;
  request_id?: string;
  method: string;
  path: string;
  status_code: number;
  duration_ms?: number;
  error_name: string;
  message: string;
  code?: string;
  stack?: string;
  user_id?: string;
  ip?: string;
  user_agent?: string;
  details?: Record<string, unknown>;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'refresh_token',
  'access_token',
  'authorization',
  'cookie',
  'secret',
  'client_secret',
  'api_key',
  'apikey',
  'private_key',
  'firebase',
]);

function redactValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (depth > 3) return '[Truncated]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redactValue(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) out[k] = '[REDACTED]';
      else out[k] = redactValue(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}...[truncated]` : value;
  return value;
}

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger('Telemetry');
  private readonly errors: ApiErrorRecord[] = [];
  private readonly maxErrors = 200;

  recordError(record: Omit<ApiErrorRecord, 'at' | 'request_id'> & { request_id?: string }): ApiErrorRecord {
    const entry: ApiErrorRecord = {
      at: new Date().toISOString(),
      request_id: record.request_id || currentRequestId(),
      method: record.method,
      path: record.path,
      status_code: record.status_code,
      duration_ms: record.duration_ms,
      error_name: record.error_name,
      message: record.message,
      code: record.code,
      stack: record.stack,
      user_id: record.user_id,
      ip: record.ip,
      user_agent: record.user_agent,
      details: record.details ? (redactValue(record.details) as Record<string, unknown>) : undefined,
    };

    this.errors.unshift(entry);
    if (this.errors.length > this.maxErrors) this.errors.length = this.maxErrors;

    apiErrorCounter.inc({
      status: String(entry.status_code),
      path: metricPath(entry.path),
      error_name: entry.error_name,
    });

    const payload = {
      type: 'api_error',
      ...entry,
      // Keep console logs compact but useful; stack is included.
    };
    this.logger.error(JSON.stringify(payload));
    emitTelemetryLog('error', entry.message, {
      type: 'api_error',
      request_id: entry.request_id,
      method: entry.method,
      path: entry.path,
      status_code: entry.status_code,
      duration_ms: entry.duration_ms,
      error_name: entry.error_name,
      code: entry.code,
      user_id: entry.user_id,
    });
    return entry;
  }

  recordFailureLog(message: string, context: Record<string, unknown> = {}): void {
    const requestId = currentRequestId();
    this.logger.warn(JSON.stringify({
      type: 'api_failure',
      at: new Date().toISOString(),
      request_id: requestId,
      message,
      context: redactValue(context),
    }));
    emitTelemetryLog('warn', message, {
      type: 'api_failure',
      request_id: requestId,
      ...(redactValue(context) as Record<string, unknown>),
    });
  }

  snapshot() {
    const now = Date.now();
    const last5m = this.errors.filter((e) => now - new Date(e.at).getTime() <= 5 * 60 * 1000).length;
    const last1h = this.errors.filter((e) => now - new Date(e.at).getTime() <= 60 * 60 * 1000).length;
    const byStatus: Record<string, number> = {};
    const byPath: Record<string, number> = {};
    for (const e of this.errors) {
      const s = String(e.status_code);
      byStatus[s] = (byStatus[s] || 0) + 1;
      const p = e.path || 'unknown';
      byPath[p] = (byPath[p] || 0) + 1;
    }
    const topPaths = Object.entries(byPath)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([path, count]) => ({ path, count }));

    return {
      total_recorded: this.errors.length,
      last_5m: last5m,
      last_1h: last1h,
      by_status: byStatus,
      top_paths: topPaths,
      recent: this.errors.slice(0, 50),
    };
  }
}
