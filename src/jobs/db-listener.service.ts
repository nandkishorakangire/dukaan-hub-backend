import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRequire } from 'node:module';
import { JobsService } from './jobs.service';

const nodeRequire = createRequire(process.cwd() + '/');

@Injectable()
export class DbListenerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbListenerService.name);
  private client: any = null;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private connecting: Promise<void> | null = null;

  constructor(private readonly config: ConfigService, private readonly jobs: JobsService) {}

  async onModuleInit() {
    const enabled = String(process.env.DB_LISTEN_ENABLED ?? 'true') === 'true';
    if (!enabled) return;
    await this.connect();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try { await this.client?.end?.(); } catch {}
  }

  private async connect() {
    if (this.stopped) return;
    // Serialize connection attempts: pg deprecates issuing a query on a
    // client that is already connecting/executing (pg@9), which overlapping
    // reconnects from error/end events could otherwise cause.
    if (this.connecting) return this.connecting;
    this.connecting = this.connectInternal().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connectInternal() {
    if (this.stopped) return;
    const url = process.env.DATABASE_URL;
    if (!url) { this.logger.warn('DB listener skipped: DATABASE_URL not set'); return; }
    try {
      const pg: any = nodeRequire('pg');
      const Client = pg.Client || pg.default?.Client;
      this.client = new Client({ connectionString: url });
      this.client.on('error', (e: any) => {
        this.logger.warn(`DB LISTEN client error: ${e?.message || e}`);
        this.scheduleReconnect();
      });
      this.client.on('end', () => { if (!this.stopped) this.scheduleReconnect(); });
      await this.client.connect();
      await this.client.query('LISTEN admin_personal_sync');
      this.client.on('notification', async (msg: any) => {
        this.logger.log(`DB NOTIFY received: ${msg?.channel} ${msg?.payload || ''}`);
        if (msg?.channel === 'admin_personal_sync') {
          await this.jobs.trigger('admin-personal-db-sync', 'api').catch((e) => this.logger.warn(`Triggered sync failed: ${e?.message || e}`));
        }
      });
      this.logger.log('Postgres LISTEN/NOTIFY listener connected (channel: admin_personal_sync)');
    } catch (e: any) {
      this.logger.warn(`DB LISTEN connect failed: ${e?.message || e}`);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      const stale = this.client;
      this.client = null;
      try { await stale?.end?.(); } catch {}
      await this.connect();
    }, 5000);
    (this.reconnectTimer as any).unref?.();
  }
}
