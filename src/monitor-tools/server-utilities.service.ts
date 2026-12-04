import { Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { accessSync, constants, existsSync, readFileSync, statfsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

export interface HealthCheck {
  name: string;
  state: 'ok' | 'degraded' | 'unavailable';
  detail: string;
}

export interface DiskInfo {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface UtilityHealthResponse {
  generatedAt: string;
  checks: HealthCheck[];
  disk: DiskInfo[];
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
    pid: number;
    uptimeSeconds: number;
    memory: NodeJS.MemoryUsage;
  };
  dependencies: Record<string, string>;
  storage: any;
}

export interface ApiRoute {
  method: string;
  path: string;
  handler: string;
  access: 'public' | 'authenticated';
}

const DEPENDENCY_KEYS = [
  '@nestjs/common',
  '@nestjs/core',
  '@nestjs/config',
  '@nestjs/swagger',
  '@prisma/client',
  'prisma',
  'prom-client',
  'socket.io',
  'helmet',
  'class-validator',
  'next',
  'react',
  'jest',
  'typescript',
];

function normalizePath(value: string | string[] | undefined): string {
  if (!value) return '';
  const parts = Array.isArray(value) ? value : [value];
  return parts
    .map((part) => String(part).replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

@Injectable()
export class ServerUtilitiesService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly discovery: DiscoveryService,
    private readonly reflector: Reflector,
    private readonly storage: StorageService,
  ) {}

  async getHealth(): Promise<UtilityHealthResponse> {
    const cwd = process.cwd();
    const uploadDir = resolve(cwd, this.config.get<string>('uploadDir') ?? 'uploads');
    const testProject = this.config.get<string>('automatedTesting.projectPath') ?? '';

    const checks: HealthCheck[] = [];
    checks.push(await this.databaseCheck());
    checks.push(this.directoryCheck('Uploads directory', uploadDir));
    checks.push(
      existsSync(resolve(cwd, 'monitor-ui/out/index.html'))
        ? { name: 'Dashboard build', state: 'ok', detail: 'monitor-ui/out/index.html is present' }
        : {
            name: 'Dashboard build',
            state: 'degraded',
            detail: 'Run npm run build:dashboard to enable /monitor',
          },
    );
    checks.push(
      testProject && existsSync(resolve(testProject, 'package.json'))
        ? { name: 'Frontend test project', state: 'ok', detail: testProject }
        : {
            name: 'Frontend test project',
            state: 'degraded',
            detail: 'Set AUTOMATED_TEST_PROJECT_PATH to the DukaanHub app directory',
          },
    );

    const requiredEnv = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
    const missing = requiredEnv.filter((key) => !process.env[key]?.trim());
    checks.push(
      missing.length === 0
        ? {
            name: 'Required environment',
            state: 'ok',
            detail: 'Database URL and JWT secrets are set',
          }
        : {
            name: 'Required environment',
            state: 'degraded',
            detail: `Missing: ${missing.join(', ')}`,
          },
    );

    const storage = this.storage.getStatusReport();
    const failedProviders = storage.providers.filter((p: any) => p.configured && p.failures > 0 && !p.available);
    const fullLike = storage.recentFailures.filter((f: any) => /full|quota|insufficient|ENOSPC/i.test(f.message || ''));
    checks.push({
      name: 'Storage providers',
      state: failedProviders.length > 0 ? 'degraded' : 'ok',
      detail: `${storage.configuredProviders.join(', ')} configured; preferred=${storage.preferredDriver}` +
        (fullLike.length ? `; storage-full/quota errors: ${fullLike.length}` : ''),
    });

    return {
      generatedAt: new Date().toISOString(),
      checks,
      disk: [cwd, uploadDir, tmpdir()].map((path) => this.diskInfo(path)),
      runtime: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
        uptimeSeconds: Math.floor(process.uptime()),
        memory: process.memoryUsage(),
      },
      dependencies: this.dependencyVersions(),
      storage,
    };
  }

  listRoutes(): ApiRoute[] {
    const routes: ApiRoute[] = [];
    const seen = new Set<string>();

    for (const wrapper of this.discovery.getControllers()) {
      const metatype = wrapper.metatype;
      if (!metatype || typeof metatype !== 'function') continue;

      const controller = metatype as unknown as new (...args: never[]) => object;
      const basePath = normalizePath(
        this.reflector.get<string | string[]>(PATH_METADATA, controller),
      );
      const prototype = controller.prototype as Record<string, (...args: never[]) => unknown>;

      for (const methodName of Object.getOwnPropertyNames(prototype)) {
        if (methodName === 'constructor') continue;
        const handler = prototype[methodName];
        if (typeof handler !== 'function') continue;

        const requestMethod = this.reflector.get<RequestMethod>(METHOD_METADATA, handler);
        if (requestMethod === undefined) continue;

        const routePath = normalizePath(
          this.reflector.get<string | string[]>(PATH_METADATA, handler),
        );
        const fullPath =
          `/api/v1/${[basePath, routePath].filter(Boolean).join('/')}`.replace(/\/+$/, '') ||
          '/api/v1';
        const verb = RequestMethod[requestMethod] ?? String(requestMethod);
        const key = `${verb}:${fullPath}`;
        if (seen.has(key)) continue;
        seen.add(key);

        routes.push({
          method: verb,
          path: fullPath,
          handler: `${controller.name}.${methodName}`,
          access:
            this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, controller]) === true
              ? 'public'
              : 'authenticated',
        });
      }
    }

    return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  }

  private async databaseCheck(): Promise<HealthCheck> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { name: 'Database', state: 'ok', detail: 'SELECT 1 succeeded' };
    } catch (error) {
      return {
        name: 'Database',
        state: 'degraded',
        detail: error instanceof Error ? error.message.slice(0, 200) : 'Connection failed',
      };
    }
  }

  private directoryCheck(name: string, path: string): HealthCheck {
    try {
      accessSync(path, constants.W_OK);
      return { name, state: 'ok', detail: path };
    } catch {
      return { name, state: 'degraded', detail: `Not writable: ${path}` };
    }
  }

  private diskInfo(path: string): DiskInfo {
    try {
      const stats = statfsSync(path);
      const totalBytes = stats.blocks * stats.bsize;
      const freeBytes = stats.bavail * stats.bsize;
      return {
        path,
        totalBytes,
        freeBytes,
        usedPercent: totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0,
      };
    } catch {
      return { path, totalBytes: 0, freeBytes: 0, usedPercent: 0 };
    }
  }

  private dependencyVersions(): Record<string, string> {
    try {
      const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const versions: Record<string, string> = {};
      for (const key of DEPENDENCY_KEYS) {
        const version = pkg.dependencies?.[key] ?? pkg.devDependencies?.[key];
        if (version) versions[key] = version;
      }
      return versions;
    } catch {
      return {};
    }
  }
}
