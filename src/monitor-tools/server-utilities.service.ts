import { BadRequestException, Injectable, OnModuleInit, Optional, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { accessSync, constants, existsSync, readFileSync, statfsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { cpus, freemem, loadavg, tmpdir, totalmem, uptime as osUptime } from 'node:os';
import { basename, extname, relative, resolve, sep } from 'node:path';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';
import { JobsService } from '../jobs/jobs.service';
import { UploadsService } from '../uploads/uploads.service';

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
    host: {
      totalMemBytes: number;
      freeMemBytes: number;
      loadAverage: number[];
      cpuCount: number;
      cpuModel: string;
      osUptimeSeconds: number;
    };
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

const HIDDEN_ENTRIES = new Set(['.git', 'node_modules']);
const READABLE_EXTENSIONS = new Set(['.txt', '.log', '.json', '.md', '.csv', '.html', '.css', '.js', '.ts', '.tsx', '.yml', '.yaml', '.xml', '.sql', '.prisma']);
const DENIED_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks']);
const MAX_TEXT_FILE_BYTES = 256 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class ServerUtilitiesService implements OnModuleInit {
  constructor(
    private readonly config: ConfigService,
    private readonly db: DbService,
    private readonly discovery: DiscoveryService,
    private readonly reflector: Reflector,
    private readonly storage: StorageService,
    @Optional() private readonly jobs?: JobsService,
    @Optional() private readonly uploads?: UploadsService,
  ) {}

  onModuleInit(): void {
    try {
      if (this.jobs && this.uploads) {
        this.jobs.register({
          id: 'media-cleanup',
          name: 'Media orphan cleanup',
          description: 'Delete storage objects left behind by deleted media assets. Disabled by default; enable/schedule from the Jobs tab.',
          enabled: false,
          scheduleType: 'interval',
          intervalMinutes: 1440,
          timeoutMs: 180000,
          maxRetries: 0,
          retryDelayMs: 1000,
          rateLimitPerMinute: 6,
          run: async () => this.uploads!.cleanupOrphanedMediaAssets({ dryRun: false, limit: 200, actorRole: 'system' }),
        });
      }
    } catch {
      // Job already registered elsewhere (e.g. duplicate module init in tests).
    }
  }

  async runMediaCleanup(
    actor: { id?: string; role?: string },
    options: { dryRun?: boolean; limit?: number; quarantineMissing?: boolean },
  ) {
    if (!this.uploads) throw new BadRequestException('Uploads service is unavailable in this module context');
    return this.uploads.cleanupOrphanedMediaAssets({
      dryRun: options?.dryRun === true,
      limit: options?.limit,
      quarantineMissing: options?.quarantineMissing === true,
      actorId: actor?.id && UUID_RE.test(String(actor.id)) ? String(actor.id) : undefined,
      actorRole: actor?.role,
    });
  }

  /** Read-only listing inside the application directory (no traversal, no secrets content). */
  async listFiles(relPath = '') {
    const root = process.cwd();
    const abs = this.resolveWithinRoot(root, relPath || '');
    const info = await stat(abs).catch(() => null);
    if (!info?.isDirectory()) throw new BadRequestException(`Path is not a directory: ${relPath || '.'}`);
    const dirents = await readdir(abs, { withFileTypes: true });
    const visible = dirents.filter((d) => !HIDDEN_ENTRIES.has(d.name));
    const entries: Array<{ name: string; path: string; type: 'directory' | 'file' | 'other'; size: number; modifiedAt: string }> = [];
    for (const dirent of visible.slice(0, 500)) {
      try {
        const entryAbs = resolve(abs, dirent.name);
        const entryStat = await stat(entryAbs);
        entries.push({
          name: dirent.name,
          path: relative(root, entryAbs).split(sep).join('/'),
          type: entryStat.isDirectory() ? 'directory' : entryStat.isFile() ? 'file' : 'other',
          size: entryStat.size,
          modifiedAt: entryStat.mtime.toISOString(),
        });
      } catch {
        // Broken symlink / permission race — skip the entry.
      }
    }
    entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
    const rel = relative(root, abs).split(sep).join('/');
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    return { path: rel, parent, entries, truncated: visible.length > 500 };
  }

  async readTextFile(relPath: string) {
    const root = process.cwd();
    const abs = this.resolveWithinRoot(root, relPath || '');
    const name = basename(abs);
    if (name.startsWith('.env') || DENIED_EXTENSIONS.has(extname(name).toLowerCase())) {
      throw new BadRequestException('Reading environment or key files is not allowed');
    }
    if (!READABLE_EXTENSIONS.has(extname(name).toLowerCase())) {
      throw new BadRequestException(`File type is not viewable as text: ${name}`);
    }
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile()) throw new BadRequestException(`Path is not a file: ${relPath}`);
    if (info.size > MAX_TEXT_FILE_BYTES) throw new BadRequestException('File is too large to view (max 256KB)');
    const content = await readFile(abs, 'utf8');
    if (content.includes('\0')) throw new BadRequestException('File appears to be binary');
    return { path: relative(root, abs).split(sep).join('/'), size: info.size, content };
  }

  private resolveWithinRoot(root: string, relPath: string): string {
    const abs = resolve(root, String(relPath || '.'));
    if (abs !== root && !abs.startsWith(root + sep)) {
      throw new BadRequestException('Path is outside the application directory');
    }
    return abs;
  }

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

    const storage = await this.storage.getStatusReport();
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
        host: {
          totalMemBytes: totalmem(),
          freeMemBytes: freemem(),
          loadAverage: loadavg(),
          cpuCount: cpus().length,
          cpuModel: cpus()[0]?.model ?? 'unknown',
          osUptimeSeconds: Math.floor(osUptime()),
        },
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
      await this.db.$queryRaw`SELECT 1`;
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
