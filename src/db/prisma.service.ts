import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Histogram, register } from 'prom-client';
import { Pool } from 'pg';

/** DB latency metric (p50/p95/p99 per model+action) for Grafana/Datadog dashboards. */
const dbQueryHistogram =
  (register.getSingleMetric('prisma_client_queries_duration_seconds') as
    | Histogram<'model' | 'action' | 'status'>
    | undefined) ??
  new Histogram({
    name: 'prisma_client_queries_duration_seconds',
    help: 'Prisma query duration in seconds.',
    labelNames: ['model', 'action', 'status'],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [register],
  });

function observeDbQuery(
  model: string,
  action: string,
  status: 'ok' | 'error',
  startedAt: bigint,
): void {
  const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
  dbQueryHistogram.observe({ model, action, status }, seconds);
}

/**
 * SINGLE DB GATEWAY (future ORM/ODM swap point).
 * Keep ORM-specific wiring here so migrations/swaps are centralized.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private connecting: Promise<void> | null = null;
  private readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is required');
    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);
    super({
      adapter,
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
    this.pool = pool;

    // Conservative global retry: safe reads always retry on transient connection errors.
    // Writes retry ONLY when explicitly marked idempotent (safe opt-in) to avoid duplicate side effects.
    (this as any).$use?.(async (params: any, next: any) => {
      const readActions = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy', 'queryRaw', 'aggregateRaw', 'findRaw']);
      const writeActions = new Set(['create', 'update', 'upsert', 'delete', 'createMany', 'updateMany', 'deleteMany', 'executeRaw']);
      const action = String(params?.action);
      const isRead = readActions.has(action);
      const isWrite = writeActions.has(action);
      const idempotentWrite = isWrite && !!(params?.args as any)?.__idempotentRetry;
      if ((params?.args as any)?.__idempotentRetry) {
        try { delete (params.args as any).__idempotentRetry; } catch {}
      }
      const maxAttempts = isRead ? 2 : (idempotentWrite ? 2 : 1);
      let lastErr: any;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const startedAt = process.hrtime.bigint();
        try {
          const result = await next(params);
          observeDbQuery(String(params?.model ?? 'raw'), action, 'ok', startedAt);
          return result;
        } catch (e: any) {
          observeDbQuery(String(params?.model ?? 'raw'), action, 'error', startedAt);
          lastErr = e;
          const canRetry = (isRead || idempotentWrite) && this.isTransientConnectionError(e) && attempt < maxAttempts;
          if (!canRetry) throw e;
          this.logger.warn(`Transient DB ${isRead ? 'read' : 'idempotent-write'} error (${params?.model || 'raw'}.${action}), retry ${attempt}/${maxAttempts}`);
          await this.connectWithRetry(1).catch(() => undefined);
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
      throw lastErr;
    });
  }

  private isTransientConnectionError(e: any) {
    const msg = String(e?.message || e || '').toLowerCase();
    const code = String(e?.code || '');
    if (code === 'P2024' || msg.includes('connection pool') || msg.includes('pool timeout') || msg.includes('timed out fetching a new connection')) {
      return false;
    }
    return ['P1001', 'P1002', 'P1008', 'P1017'].includes(code)
      || msg.includes("can't reach database server")
      || msg.includes('server closed the connection')
      || msg.includes('terminating connection')
      || msg.includes('econnreset')
      || msg.includes('etimedout')
      || msg.includes('connection refused');
  }

  async connectWithRetry(maxAttempts = 5): Promise<void> {
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      let lastErr: any;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          await this.$connect();
          this.logger.log('Connected to PostgreSQL');
          return;
        } catch (e: any) {
          lastErr = e;
          this.logger.warn(`Database connection attempt ${attempt}/${maxAttempts} failed: ${e?.message || e}`);
          if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, Math.min(1000 * attempt, 5000)));
        }
      }
      throw lastErr;
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.connectWithRetry(5);
    } catch (error) {
      this.logger.warn(`Database connection failed on startup: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    await this.pool.end().catch(() => undefined);
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
