import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, register } from 'prom-client';

/** Collapses high-cardinality ids so metric labels stay bounded. */
function normalizeRoute(path: string): string {
  return (path.split('?')[0] ?? path)
    .replace(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi,
      '/:id',
    )
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .slice(0, 160);
}

export interface RecentRequest {
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  at: string;
}

@Injectable()
export class RequestStatsService {
  private total = 0;
  private failures = 0;
  private active = 0;
  private readonly status: Record<string, number> = {
    '2xx': 0,
    '3xx': 0,
    '4xx': 0,
    '5xx': 0,
  };
  private readonly methods: Record<string, number> = {};
  private readonly recent: RecentRequest[] = [];
  private latencySum = 0;
  private readonly startedAt = Date.now();

  private readonly requestsCounter = new Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests handled by the API.',
    labelNames: ['method', 'status'],
    registers: [register],
  });

  private readonly failureCounter = new Counter({
    name: 'http_request_failures_total',
    help: 'Total number of failed (5xx) HTTP responses.',
    registers: [register],
  });

  private readonly activeGauge = new Gauge({
    name: 'http_requests_active',
    help: 'Number of HTTP requests currently in flight.',
    registers: [register],
  });

  private readonly latencyHistogram = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds (for API latency panels and p95/p99 alerts).',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [register],
  });

  /** Called when a request enters the pipeline. */
  begin(): void {
    this.active += 1;
    this.activeGauge.set(this.active);
  }

  /** Called when a request leaves the pipeline (completed or aborted). */
  end(): void {
    this.active = Math.max(0, this.active - 1);
    this.activeGauge.set(this.active);
  }

  record(method: string, path: string, status: number, durationMs: number): void {
    this.total += 1;
    this.latencySum += durationMs;

    const bucket = `${Math.floor(status / 100)}xx`;
    if (bucket in this.status) this.status[bucket] += 1;

    this.methods[method] = (this.methods[method] ?? 0) + 1;

    if (status >= 500) {
      this.failures += 1;
      this.failureCounter.inc();
    }

    this.requestsCounter.inc({ method, status: String(status) });
    this.latencyHistogram.observe(
      { method, route: normalizeRoute(path), status: String(status) },
      durationMs / 1000,
    );

    this.recent.unshift({
      method,
      path: path.length > 120 ? `${path.slice(0, 117)}...` : path,
      status,
      duration_ms: durationMs,
      at: new Date().toISOString(),
    });
    if (this.recent.length > 20) this.recent.pop();
  }

  snapshot() {
    return {
      total: this.total,
      active: this.active,
      failures: this.failures,
      uptime_seconds: Math.round((Date.now() - this.startedAt) / 1000),
      average_latency_ms: this.total > 0 ? Math.round(this.latencySum / this.total) : 0,
      by_status: { ...this.status },
      by_method: { ...this.methods },
      recent: [...this.recent],
    };
  }
}
