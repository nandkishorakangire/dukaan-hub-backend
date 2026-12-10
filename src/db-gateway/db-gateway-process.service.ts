import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChildProcess, spawn } from 'node:child_process';
import * as path from 'node:path';

@Injectable()
export class DbGatewayProcessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbGatewayProcessService.name);
  private child: ChildProcess | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const enabled = String(process.env.DB_GATEWAY_AUTOSTART ?? 'false') === 'true';
    if (!enabled) return;
    if (process.env.VERCEL) {
      this.logger.warn('DB gateway autostart skipped on Vercel/serverless environment.');
      return;
    }

    const script = path.join(process.cwd(), 'scripts', 'db-gateway.mjs');
    const port = String(process.env.DB_GATEWAY_PORT || '8787');
    const token = String(process.env.DB_GATEWAY_TOKEN || '');
    const allow = String(process.env.DB_GATEWAY_ALLOW_DB_PATHS || './admin-personal.db,./monitor.db');

    this.child = spawn(process.execPath, [script], {
      env: { ...process.env, DB_GATEWAY_PORT: port, DB_GATEWAY_TOKEN: token, DB_GATEWAY_ALLOW_DB_PATHS: allow },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.child.stdout?.on('data', (d) => this.logger.log(`[db-gateway] ${String(d).trim()}`));
    this.child.stderr?.on('data', (d) => this.logger.warn(`[db-gateway] ${String(d).trim()}`));
    this.child.on('exit', (code, signal) => {
      this.logger.warn(`DB gateway exited (code=${code}, signal=${signal})`);
      this.child = null;
    });
    this.logger.log(`DB gateway autostarted (port=${port})`);
  }

  onModuleDestroy() {
    if (this.child && !this.child.killed) {
      this.child.kill('SIGTERM');
      this.child = null;
    }
  }
}
