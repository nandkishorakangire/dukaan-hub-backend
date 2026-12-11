import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '.prisma/monitor-client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

@Injectable()
export class MonitorPrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService) {
    const configured = (
      config.get<string>('monitor.databaseUrl') ||
      config.get<string>('monitorAuth.databaseUrl') ||
      ''
    ).trim();
    // Vercel/serverless filesystem is read-only except /tmp.
    const fallback = process.env.VERCEL ? 'file:/tmp/monitor.db' : 'file:./monitor.db';
    let url = configured || fallback;
    if (process.env.VERCEL && /^file:\.?\/?(?!\/tmp\/)/i.test(url)) {
      const name = url.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'monitor.db';
      url = `file:/tmp/${name}`;
    }
    const adapter = new PrismaBetterSqlite3({ url });
    super({ adapter });
  }

  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}
