import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { RealtimeService } from '../realtime/realtime.service';

const MAX_ATTEMPTS = 10;
const POLL_INTERVAL_MS = 5000;

/**
 * Transactional outbox: business transactions insert rows here in the same
 * tx (see enqueueOrderChanged), and this relay publishes them at-least-once
 * after commit. A crash between commit and publish no longer loses the
 * realtime notification — the next poll retries the pending row.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly db: DbService,
    private readonly realtime: RealtimeService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.processBatch().catch(() => undefined);
    }, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Insert an outbox row using the caller's tx client (or DbService adapter). */
  async enqueue(client: any, eventType: string, aggregateType: string, aggregateId: string | null, payload: unknown): Promise<void> {
    const data = {
      event_type: eventType,
      aggregate_type: aggregateType,
      aggregate_id: aggregateId,
      payload: payload as any,
      status: 'pending',
    };
    if (typeof client?.outboxEvent?.create === 'function') {
      await client.outboxEvent.create({ data });
      return;
    }
    await client.create('outboxEvent', { data });
  }

  /** Convenience for the dominant order.changed event shape. */
  async enqueueOrderChanged(
    client: any,
    order: any,
    participants: string[],
    notifications: Array<{ user_id: string; payload: unknown }> = [],
  ): Promise<void> {
    await this.enqueue(client, 'order.changed', 'order', order?.id ?? null, {
      order,
      participants,
      notifications,
    });
  }

  async processBatch(limit = 50): Promise<{ processed: number; failed: number }> {
    if (this.processing) return { processed: 0, failed: 0 };
    this.processing = true;
    let processed = 0;
    let failed = 0;
    try {
      const staleCutoff = new Date(Date.now() - 5 * 60 * 1000);
      const rows = await this.db
        .findMany('outboxEvent', {
          where: { OR: [{ status: 'pending' }, { status: 'processing', updated_at: { lt: staleCutoff } }] },
          orderBy: { created_at: 'asc' },
          take: limit,
        })
        .catch(() => []);
      for (const row of rows as any[]) {
        try {
          // Claim the row so concurrent relays (multiple instances) cannot
          // dispatch the same event twice; stale processing rows are reclaimable.
          const claimed = await this.db.updateMany('outboxEvent', {
            where: { id: row.id, status: row.status },
            data: { status: 'processing' },
          });
          if (!claimed?.count) continue;
          await this.dispatch(row);
          await this.db.updateOne('outboxEvent', {
            where: { id: row.id },
            data: { status: 'sent', sent_at: new Date(), last_error: null },
          });
          processed++;
        } catch (err) {
          failed++;
          const attempts = Number(row.attempts ?? 0) + 1;
          await this.db
            .updateOne('outboxEvent', {
              where: { id: row.id },
              data: {
                status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
                attempts,
                last_error: String((err as Error)?.message || err).slice(0, 500),
              },
            })
            .catch(() => undefined);
          this.logger.warn(`Outbox dispatch failed for ${row.event_type} ${row.id} (attempt ${attempts}): ${(err as Error)?.message || err}`);
        }
      }
    } finally {
      this.processing = false;
    }
    return { processed, failed };
  }

  /** Opportunistic relay right after a commit (the interval poll is the backstop). */
  async processOnce(): Promise<void> {
    await this.processBatch().catch(() => undefined);
  }

  private async dispatch(row: any): Promise<void> {
    const payload = (row.payload ?? {}) as any;
    if (row.event_type === 'order.changed') {
      this.realtime.emitOrderUpdate(row.aggregate_id, payload.order, payload.participants ?? []);
      for (const n of payload.notifications ?? []) {
        if (n?.user_id) this.realtime.emitNotification(n.user_id, n.payload);
      }
      return;
    }
    throw new Error(`Unknown outbox event type: ${row.event_type}`);
  }
}
