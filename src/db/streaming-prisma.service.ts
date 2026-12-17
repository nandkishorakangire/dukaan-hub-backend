import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

async function loadStreamingPrismaClient(): Promise<any> {
  // @ts-ignore - generated client (generated in postinstall/prisma:generate:all)
  const mod: any = await import('.prisma/streaming-postgres-client');
  return mod.PrismaClient;
}

@Injectable()
export class StreamingPrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StreamingPrismaService.name);
  private client: any = null;
  private pool: Pool | null = null;
  private initPromise: Promise<void> | null = null;
  readonly url: string;

  get testStream() { return this.client?.testStream; }
  get testStreamResource() { return this.client?.testStreamResource; }
  get testStreamCatalogMeta() { return this.client?.testStreamCatalogMeta; }

  constructor(config: ConfigService) {
    this.url = (
      config.get<string>('streaming.databaseUrl') ||
      process.env.STREAMING_DATABASE_URL ||
      ''
    ).trim();
  }

  async ensureReady() {
    if (!this.initPromise) this.initPromise = this.init();
    return this.initPromise;
  }

  async onModuleInit() {
    await this.ensureReady();
  }

  private async init() {
    if (!this.url) {
      throw new Error('STREAMING_DATABASE_URL is required');
    }
    if (!/^postgres(ql)?:\/\//i.test(this.url)) {
      throw new Error('STREAMING_DATABASE_URL must be a PostgreSQL connection string');
    }

    const StreamingPrismaClient = await loadStreamingPrismaClient();
    this.pool = new Pool({ connectionString: this.url });
    const adapter = new PrismaPg(this.pool);
    this.client = new StreamingPrismaClient({ adapter });
    await this.client.$connect();
    this.logger.log('Streaming DB ready (postgres)');
  }

  async onModuleDestroy() {
    if (this.client?.$disconnect) await this.client.$disconnect().catch(() => undefined);
    if (this.pool) await this.pool.end().catch(() => undefined);
  }
}
