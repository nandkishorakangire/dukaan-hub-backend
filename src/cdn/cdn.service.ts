import {
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import sharp from 'sharp';
import { StorageService } from '../storage/storage.service';
import {
  createRedisSharedState,
  MemoryCounterStore,
  MemoryLockStore,
  type CounterStore,
  type LockStore,
  type SharedStorageState,
} from '../storage/storage-shared';
import {
  cacheKey,
  contentTypeFor,
  formatExtension,
  negotiateFormat,
  parseImageQuery,
  type ImageFormat,
  type ImageQuery,
} from './image-query';
import { fetchRemoteImage, isRemoteSource, readLocalImage, selfUrlPath, sizedUpstreamUrl, sourceKind, swapOrigin } from './image-source';
import { CircuitBreaker } from './circuit-breaker';
import { cdnMetrics } from './cdn-metrics';
import { selectCacheEvictions } from './cache-prune';

export interface CdnImageResult {
  buffer: Buffer;
  contentType: string;
  etag: string;
  cache: 'HIT' | 'MISS';
  /** Whether the bytes came from our own public storage or an outside domain. */
  source: 'local' | 'remote';
}

@Injectable()
export class CdnService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CdnService.name);
  private readonly cacheDir: string;
  private readonly cacheMaxAgeSeconds: number;
  private readonly maxDimension: number;
  private readonly maxSourceBytes: number;
  private readonly requestTimeoutMs: number;
  private readonly allowedHosts: string[];
  private readonly allowPrivateHosts: boolean;
  private readonly defaultQuality: number;
  private readonly publicBaseUrl: string;
  private readonly failoverOrigins: string[];
  /** Request collapsing: one upstream job per cache key at a time. */
  private readonly inFlight = new Map<string, Promise<CdnImageResult>>();
  private counters: CounterStore = new MemoryCounterStore();
  private locks: LockStore = new MemoryLockStore();
  private sharedState?: SharedStorageState;
  /** Coordinate cache fills across instances (requires a shared cache dir). */
  private readonly sharedCache: boolean;
  private readonly sharedStateMode: 'memory' | 'redis';
  private readonly sharedStateFailOpen: boolean;
  private readonly redisUrl: string;
  private readonly maxConcurrency: number;
  private activeTransforms = 0;
  private readonly transformQueue: Array<() => void> = [];
  private readonly maxQueue: number;
  private readonly circuitFailureThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly cacheMaxBytes: number;
  private pruning: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly storage: StorageService,
  ) {
    const storageRoot = this.storage.getLocalRoot();
    const configuredCacheDir = (this.config.get<string>('cdn.cacheDir') ?? '').trim();
    this.cacheDir = configuredCacheDir
      ? isAbsolute(configuredCacheDir)
        ? configuredCacheDir
        : join(storageRoot, configuredCacheDir)
      : join(storageRoot, 'cdn-cache');
    this.cacheMaxAgeSeconds = Number(this.config.get<number>('cdn.cacheMaxAgeSeconds') ?? 31536000);
    this.maxDimension = Number(this.config.get<number>('cdn.maxDimension') ?? 4096);
    this.maxSourceBytes = Number(this.config.get<number>('cdn.maxSourceBytes') ?? 15 * 1024 * 1024);
    this.requestTimeoutMs = Number(this.config.get<number>('cdn.requestTimeoutMs') ?? 8000);
    this.allowedHosts = this.config.get<string[]>('cdn.allowedHosts') ?? [];
    this.allowPrivateHosts = this.config.get<boolean>('cdn.allowPrivateHosts') === true;
    this.defaultQuality = Number(this.config.get<number>('cdn.defaultQuality') ?? 72);
    this.publicBaseUrl = (this.config.get<string>('publicBaseUrl') ?? '').replace(/\/$/, '');
    this.failoverOrigins = this.config.get<string[]>('cdn.failoverOrigins') ?? [];
    this.sharedCache = this.config.get<boolean>('cdn.sharedCache') === true;
    this.sharedStateMode =
      this.config.get<string>('storage.sharedState') === 'redis' ? 'redis' : 'memory';
    this.sharedStateFailOpen = this.config.get<boolean>('storage.sharedStateFailOpen') === true;
    this.redisUrl = this.config.get<string>('storage.redisUrl') ?? '';
    this.maxConcurrency = Number(this.config.get<number>('cdn.maxConcurrency') ?? 8);
    this.maxQueue = Number(this.config.get<number>('cdn.maxQueue') ?? 100);
    this.circuitFailureThreshold = Number(
      this.config.get<number>('cdn.circuitFailureThreshold') ?? 5,
    );
    this.circuitCooldownMs = Number(this.config.get<number>('cdn.circuitCooldownMs') ?? 30_000);
    this.cacheMaxBytes = Number(this.config.get<number>('cdn.cacheMaxBytes') ?? 0);
  }

  async onModuleInit(): Promise<void> {
    if (this.sharedStateMode !== 'redis') return;
    if (!this.redisUrl) {
      const message = 'REDIS_URL is required when STORAGE_SHARED_STATE=redis';
      if (!this.sharedStateFailOpen) throw new Error(message);
      this.logger.error(`${message}; falling back to in-memory state`);
      return;
    }
    try {
      this.sharedState = await createRedisSharedState(this.redisUrl);
      this.counters = this.sharedState.counters;
      this.locks = this.sharedState.locks;
    } catch (error: any) {
      if (!this.sharedStateFailOpen) throw error;
      this.logger.error(
        `Shared Redis state unavailable; using in-memory CDN state: ${error?.message || error}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.sharedState?.close();
  }

  get cacheSeconds(): number {
    return this.cacheMaxAgeSeconds;
  }

  async render(raw: Record<string, unknown>, accept?: string): Promise<CdnImageResult> {
    await this.counters.increment('cdn.requests');
    cdnMetrics.requests.inc();
    try {
      const result = await this.renderImage(raw, accept);
      await this.counters.increment(result.cache === 'HIT' ? 'cdn.hits' : 'cdn.misses');
      await this.counters.increment('cdn.bytes', result.buffer.length);
      if (result.cache === 'HIT') cdnMetrics.hits.inc();
      else cdnMetrics.misses.inc();
      cdnMetrics.bytes.inc(result.buffer.length);
      return result;
    } catch (error) {
      await this.counters.increment('cdn.errors');
      cdnMetrics.errors.inc();
      throw error;
    }
  }

  private async renderImage(
    raw: Record<string, unknown>,
    accept?: string,
  ): Promise<CdnImageResult> {
    const query = parseImageQuery(raw, {
      maxDimension: this.maxDimension,
      defaultQuality: this.defaultQuality,
    });
    const format = negotiateFormat(accept, query);
    const key = cacheKey(query, format);
    const etag = `"${key}"`;
    const file = join(this.cacheDir, `${key}.${formatExtension(format)}`);

    const cached = await this.readCache(file);
    if (cached) {
      return {
        buffer: cached,
        contentType: contentTypeFor(format),
        etag,
        cache: 'HIT',
        source: sourceKind(query.source, this.publicBaseUrl),
      };
    }

    // Request collapsing: concurrent misses for the same variant share one
    // upstream fetch and one sharp transform (per process).
    const running = this.inFlight.get(key);
    if (running) return running;

    // Load shedding: refuse new transforms when the queue is saturated rather
    // than letting memory/event-loop pressure take the whole process down.
    if (this.transformQueue.length >= this.maxQueue) {
      throw new ServiceUnavailableException('Image CDN is busy; retry shortly');
    }

    // With a shared cache directory, a Redis lock prevents two instances from
    // filling the same variant at once. Waiters poll for the shared file.
    const lockRelease = this.sharedCache
      ? await this.locks.acquire(`cdn:${key}`, Math.max(10_000, this.requestTimeoutMs * 3))
      : null;
    if (this.sharedCache && !lockRelease) {
      const waited = await this.waitForCache(file, 10_000);
      if (waited) {
        return {
          buffer: waited,
          contentType: contentTypeFor(format),
          etag,
          cache: 'HIT',
          source: sourceKind(query.source, this.publicBaseUrl),
        };
      }
    }

    const job = this.renderVariant(query, format, file, etag).finally(async () => {
      this.inFlight.delete(key);
      if (lockRelease) await lockRelease().catch(() => undefined);
    });
    this.inFlight.set(key, job);
    return job;
  }

  private async waitForCache(file: string, timeoutMs: number): Promise<Buffer | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const cached = await this.readCache(file);
      if (cached) return cached;
    }
    return null;
  }

  /** Reserves a sharp slot; queued waiters take the slot before resolving. */
  private async acquireTransformSlot(): Promise<void> {
    if (this.activeTransforms < this.maxConcurrency) {
      this.activeTransforms += 1;
      cdnMetrics.activeTransforms.set(this.activeTransforms);
      return;
    }
    await new Promise<void>((resolve) => {
      this.transformQueue.push(() => {
        this.activeTransforms += 1;
        cdnMetrics.activeTransforms.set(this.activeTransforms);
        resolve();
      });
    });
    cdnMetrics.transformQueue.set(this.transformQueue.length);
  }

  private releaseTransformSlot(): void {
    this.activeTransforms -= 1;
    cdnMetrics.activeTransforms.set(this.activeTransforms);
    const next = this.transformQueue.shift();
    cdnMetrics.transformQueue.set(this.transformQueue.length);
    if (next) next();
  }

  private async withTransformSlot<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquireTransformSlot();
    try {
      return await fn();
    } finally {
      this.releaseTransformSlot();
    }
  }

  private async renderVariant(
    query: ImageQuery,
    format: ImageFormat,
    file: string,
    etag: string,
  ): Promise<CdnImageResult> {
    const source = await this.loadSource(query.source, query.width ?? query.height);
    const buffer = await this.withTransformSlot(() =>
      this.transform(source.buffer, query, format),
    );
    await this.writeCache(file, buffer);
    this.logger.debug(`Rendered ${format} ${buffer.length}B from ${query.source}`);

    return {
      buffer,
      contentType: contentTypeFor(format),
      etag,
      cache: 'MISS',
      source: source.origin,
    };
  }

  /** Safe, secret-free operational snapshot for the public status route. */
  async status() {
    const counters = await this.counters.snapshot().catch(() => ({}));
    return {
      service: 'image-cdn',
      sharp: sharp.versions.sharp,
      allowedHosts: this.allowedHosts.length,
      failoverOrigins: this.failoverOrigins.length,
      allowPrivateHosts: this.allowPrivateHosts,
      maxDimension: this.maxDimension,
      cacheMaxAgeSeconds: this.cacheMaxAgeSeconds,
      inFlight: this.inFlight.size,
      transformQueue: this.transformQueue.length,
      activeTransforms: this.activeTransforms,
      sharedCache: this.sharedCache,
      counters,
    };
  }

  /** Disk-cache size; the cache doubles as our origin shield. */
  async getCacheStats(): Promise<{ files: number; bytes: number }> {
    let files = 0;
    let bytes = 0;

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      await Promise.all(
        entries.map(async (entry) => {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) return walk(path);
          if (!entry.isFile()) return;
          try {
            const info = await stat(path);
            files += 1;
            bytes += info.size;
          } catch {
            // A concurrent purge may remove the file between readdir and stat.
          }
        }),
      );
    };

    await walk(this.cacheDir);
    return { files, bytes };
  }

  /** Purges every cached variant (admin operation). */
  async purgeCache(): Promise<{ removed: number }> {
    const before = await this.getCacheStats();
    await rm(this.cacheDir, { recursive: true, force: true });
    return { removed: before.files };
  }

  private async loadSource(source: string, targetWidth?: number) {
    const selfPath = selfUrlPath(source, this.publicBaseUrl);
    if (selfPath !== null) {
      if (!selfPath.startsWith('/public/')) {
        throw new ForbiddenException(
          'Only /public media on this host is served through the image CDN',
        );
      }
      return readLocalImage(this.storage.getLocalRoot(), selfPath, this.maxSourceBytes);
    }

    if (isRemoteSource(source)) {
      const upstream =
        targetWidth !== undefined
          ? sizedUpstreamUrl(source, Math.min(this.maxDimension, Math.max(1, targetWidth * 2)))
          : source;
      const limits = {
        allowedHosts: this.allowedHosts,
        maxBytes: this.maxSourceBytes,
        timeoutMs: this.requestTimeoutMs,
        allowPrivateHosts: this.allowPrivateHosts,
      };
      const candidates = [
        upstream,
        ...this.failoverOrigins.map((origin) => swapOrigin(upstream, origin)),
      ];

      let lastError: unknown;
      for (const candidate of [...new Set(candidates)]) {
        let host = 'unknown';
        try {
          host = new URL(candidate).hostname.toLowerCase();
        } catch {
          // keep "unknown"
        }
        const breaker = this.breakerFor(host);
        if (!breaker.canRequest()) {
          lastError = new ServiceUnavailableException(
            `Upstream ${host} is temporarily unavailable`,
          );
          continue;
        }
        try {
          const loaded = await fetchRemoteImage(candidate, limits);
          breaker.recordSuccess();
          this.refreshCircuitGauge();
          return loaded;
        } catch (error) {
          breaker.recordFailure();
          this.refreshCircuitGauge();
          lastError = error;
          if (!this.isFailoverRetryable(error)) throw error;
          this.logger.warn(`Upstream ${candidate} failed; trying the next origin`);
        }
      }
      throw lastError;
    }
    return readLocalImage(this.storage.getLocalRoot(), source, this.maxSourceBytes);
  }

  private breakerFor(host: string): CircuitBreaker {    let breaker = this.breakers.get(host);
    if (!breaker) {
      breaker = new CircuitBreaker({
        failureThreshold: this.circuitFailureThreshold,
        cooldownMs: this.circuitCooldownMs,
      });
      this.breakers.set(host, breaker);
    }
    return breaker;
  }

  private refreshCircuitGauge(): void {
    cdnMetrics.openCircuits.set(
      [...this.breakers.values()].filter((breaker) => breaker.getState() === 'open').length,
    );
  }

  /** Only transport/upstream failures are worth retrying on another origin. */
  private isFailoverRetryable(error: unknown): boolean {
    return error instanceof HttpException && [502, 504].includes(error.getStatus());
  }

  private async transform(
    input: Buffer,
    query: ImageQuery,
    format: ImageFormat,
  ): Promise<Buffer> {
    try {
      let pipeline = sharp(input, {
        failOn: 'none',
        limitInputPixels: 100_000_000,
        animated: false,
      }).rotate();

      if (query.width !== undefined || query.height !== undefined) {
        pipeline = pipeline.resize({
          width: query.width,
          height: query.height,
          fit: query.fit,
          position: 'centre',
          withoutEnlargement: true,
          background: query.background,
        });
      }
      if (query.blur > 0) pipeline = pipeline.blur(Math.min(100, query.blur));
      if (query.monochrome) pipeline = pipeline.grayscale();

      const background = query.background ?? '#ffffff';
      switch (format) {
        case 'jpeg':
          pipeline = pipeline
            .flatten({ background })
            .jpeg({ quality: query.quality, mozjpeg: true, progressive: true });
          break;
        case 'png':
          pipeline = pipeline.png({ compressionLevel: 9 });
          break;
        case 'webp':
          pipeline = pipeline.webp({ quality: query.quality, effort: 4 });
          break;
        case 'avif':
          pipeline = pipeline.avif({ quality: query.quality, effort: 4 });
          break;
        case 'gif':
          pipeline = pipeline.gif();
          break;
      }

      const { data } = await pipeline.toBuffer({ resolveWithObject: true });
      if (!data.length) throw new Error('empty output');
      return data;
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      throw new UnsupportedMediaTypeException('Source is not a decodable image');
    }
  }

  private async readCache(file: string): Promise<Buffer | null> {
    try {
      return await readFile(file);
    } catch (error: any) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  private async writeCache(file: string, buffer: Buffer): Promise<void> {
    try {
      await mkdir(this.cacheDir, { recursive: true });
      const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temp, buffer);
      await rename(temp, file);
      if (this.cacheMaxBytes > 0) await this.pruneCache();
    } catch (error: any) {
      // A cache failure must never fail the image response.
      this.logger.warn(`Could not write CDN cache: ${error?.message || error}`);
    }
  }

  /** Deletes the oldest variants when the cache exceeds CDN_CACHE_MAX_MB. */
  private async pruneCache(): Promise<void> {
    if (this.pruning) return this.pruning;

    const job = (async () => {
      const entries: Array<{ path: string; size: number; mtimeMs: number }> = [];
      const walk = async (dir: string): Promise<void> => {
        let items;
        try {
          items = await readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const item of items) {
          const path = join(dir, item.name);
          if (item.isDirectory()) {
            await walk(path);
            continue;
          }
          if (!item.isFile()) continue;
          try {
            const info = await stat(path);
            entries.push({ path, size: info.size, mtimeMs: info.mtimeMs });
          } catch {
            // Concurrent purge/eviction.
          }
        }
      };

      await walk(this.cacheDir);
      for (const path of selectCacheEvictions(entries, this.cacheMaxBytes)) {
        await unlink(path).catch(() => undefined);
      }
    })()
      .catch((error: any) =>
        this.logger.warn(`Could not prune CDN cache: ${error?.message || error}`),
      )
      .finally(() => {
        this.pruning = null;
      });

    this.pruning = job;
    return job;
  }
}
