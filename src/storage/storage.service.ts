import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeFileToken, decodeFileToken } from './file-token';
import { isRetryableStorageError, storageErrorCode } from './storage-errors';
import {
  createRedisSharedState,
  MemoryLimiter,
  MemoryStatusStore,
  type SharedStorageState,
  type StorageLimiter,
  type StorageStatusEntry,
  type StorageStatusStore,
} from './storage-shared';
import { configuredS3Drivers, emptyS3ConfigMap, isS3Driver, resolveS3Configs, EMPTY_S3_CONFIG, type S3ConfigMap, type S3Driver, type S3StorageConfig } from './storage-providers';

export type StorageDriver = 'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing';

export type MediaVisibility = 'public' | 'private';

const ALL_STORAGE_DRIVERS: StorageDriver[] = [
  'local',
  's3',
  'r2',
  'b2',
  'supabase',
  'gcs',
  'uploadthing',
];

export interface StorageReplica {
  driver: StorageDriver;
  bucket: string;
  key: string;
  url: string | null;
  status: 'ok' | 'failed';
  error?: string;
}

export interface StoredFile {
  filename: string;
  original_name: string;
  mime_type: string;
  size: number;
  url: string | null;
  path: string;
  key: string;
  driver: StorageDriver;
  visibility: MediaVisibility;
  /** Bucket that accepted the write, when the driver has several. */
  bucket?: string;
  /** Stable alias of that bucket (for metadata/status). */
  bucketAlias?: string;
  /** Best-effort copies written to STORAGE_REPLICATE_TO targets. */
  replicas?: StorageReplica[];
}

export interface StorageProviderStatus {
  driver: StorageDriver;
  configured: boolean;
  available: boolean;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
  failures: number;
  successes: number;
}

export interface StorageFailureEvent {
  at: string;
  driver: StorageDriver;
  operation: 'save' | 'probe';
  message: string;
  code?: string;
}

@Injectable()
export class StorageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageService.name);
  private readonly preferredDriver: StorageDriver;
  private readonly localRoot: string;
  private readonly publicBaseUrl: string;
  private readonly privateAccessTtlSeconds: number;
  private readonly s3Compatible: S3ConfigMap;
  private readonly unknownBucketPolicy: 'warn' | 'fail';
  private readonly replicateTo: string[];
  private readonly gcs: {
    bucket: string; projectId: string; clientEmail: string; privateKey: string; publicBaseUrl: string; prefix: string;
  };
  private readonly uploadthing: { token: string; appId: string; publicBaseUrl: string };
  private s3Clients = new Map<string, any>();
  private gcsBucket: any = null;
  private readonly status = new Map<StorageDriver, StorageProviderStatus>();
  private readonly failures: StorageFailureEvent[] = [];
  private readonly maxFailures = 100;
  private readonly providerLimits: Record<StorageDriver, { rps: number; concurrency: number; maxRetries: number; baseBackoffMs: number }> = {
    local: { rps: 50, concurrency: 10, maxRetries: 1, baseBackoffMs: 200 },
    s3: { rps: 100, concurrency: 20, maxRetries: 3, baseBackoffMs: 300 },
    r2: { rps: 25, concurrency: 10, maxRetries: 3, baseBackoffMs: 400 }, // conservative; monthly op quotas
    b2: { rps: 50, concurrency: 10, maxRetries: 4, baseBackoffMs: 500 }, // B2 default 500 req/s account-wide; backoff on 503
    supabase: { rps: 10, concurrency: 5, maxRetries: 3, baseBackoffMs: 500 },
    gcs: { rps: 50, concurrency: 10, maxRetries: 3, baseBackoffMs: 300 },
    uploadthing: { rps: 8, concurrency: 4, maxRetries: 3, baseBackoffMs: 500 }, // burst protection ~10/sec
  };
  private limiter: StorageLimiter = new MemoryLimiter();
  private statusStore: StorageStatusStore = new MemoryStatusStore();
  private sharedState?: SharedStorageState;
  private readonly localActive = new Map<string, number>();
  private readonly sharedStateMode: 'memory' | 'redis';
  private readonly sharedStateFailOpen: boolean;
  private readonly redisUrl: string;

  constructor(private readonly config: ConfigService) {
    const driver = this.config.get<string>('storage.driver');
    this.preferredDriver = (['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as const).includes(driver as any)
      ? (driver as StorageDriver) : 'local';
    const configuredRoot = (this.config.get<string>('storage.localRoot') || '').trim();
    this.publicBaseUrl = (this.config.get<string>('publicBaseUrl') ?? '').replace(/\/$/, '');
    this.privateAccessTtlSeconds = Math.max(60, Number(this.config.get<number>('storage.privateAccessTtlSeconds') ?? 300));
    this.s3Compatible = this.config.get<S3ConfigMap>('storage.s3Compatible') ?? emptyS3ConfigMap();
    this.unknownBucketPolicy =
      this.config.get<string>('storage.unknownBucketPolicy') === 'warn' ? 'warn' : 'fail';
    this.replicateTo = this.config.get<string[]>('storage.replicateTo') ?? [];
    this.gcs = {
      bucket: this.config.get<string>('storage.gcs.bucket') ?? '',
      projectId: this.config.get<string>('storage.gcs.projectId') ?? '',
      clientEmail: this.config.get<string>('storage.gcs.clientEmail') ?? '',
      privateKey: this.config.get<string>('storage.gcs.privateKey') ?? '',
      publicBaseUrl: (this.config.get<string>('storage.gcs.publicBaseUrl') ?? '').replace(/\/$/, ''),
      prefix: (this.config.get<string>('storage.gcs.prefix') ?? '').replace(/^\/+|\/+$/g, ''),
    };
    this.uploadthing = {
      token: this.config.get<string>('storage.uploadthing.token') ?? '',
      appId: this.config.get<string>('storage.uploadthing.appId') ?? '',
      publicBaseUrl: (this.config.get<string>('storage.uploadthing.publicBaseUrl') ?? '').replace(/\/$/, ''),
    };
    this.localRoot = this.resolveLocalRoot(configuredRoot);
    this.sharedStateMode =
      this.config.get<string>('storage.sharedState') === 'redis' ? 'redis' : 'memory';
    this.sharedStateFailOpen = this.config.get<boolean>('storage.sharedStateFailOpen') === true;
    this.redisUrl = this.config.get<string>('storage.redisUrl') ?? '';
    this.initStatus();
  }

  getDriver() { return this.preferredDriver; }
  getLocalRoot() { return this.localRoot; }

  /** Configured bucket names for an S3-compatible driver. */
  getBuckets(driver: StorageDriver): string[] {
    return isS3Driver(driver) ? this.s3Configs(driver).map((config) => config.bucket) : [];
  }

  /** Best-effort bucket name for a stored public URL. */
  bucketFromUrl(url?: string | null): string {
    if (!url) return '';
    for (const driver of ['s3', 'r2', 'b2', 'supabase'] as S3Driver[]) {
      for (const config of this.s3Configs(driver)) {
        if (config.publicBaseUrl && url.startsWith(`${config.publicBaseUrl}/`)) {
          return config.bucket;
        }
      }
    }
    return '';
  }

  /** Stable alias configured for a bucket (empty when unknown). */
  aliasForBucket(driver: StorageDriver, bucket?: string | null): string {
    if (!isS3Driver(driver) || !bucket) return '';
    return this.s3Configs(driver).find((config) => config.bucket === bucket)?.alias ?? '';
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
      this.limiter = this.sharedState.limiter;
      this.statusStore = this.sharedState.status;
    } catch (error: any) {
      if (!this.sharedStateFailOpen) throw error;
      this.logger.error(
        `Shared Redis state unavailable; using in-memory state: ${error?.message || error}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.sharedState?.close();
  }

  private initStatus() {
    for (const driver of ['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as StorageDriver[]) {
      const configured = this.isConfigured(driver);
      this.status.set(driver, { driver, configured, available: configured, failures: 0, successes: 0 });
    }
  }

  private isConfigured(driver: StorageDriver): boolean {
    if (driver === 'local') return true;
    if (isS3Driver(driver)) {
      return configuredS3Drivers(this.s3Compatible, this.preferredDriver).includes(driver);
    }
    if (driver === 'gcs') return !!this.gcs.bucket;
    if (driver === 'uploadthing') return !!this.uploadthing.token;
    return false;
  }

  getConfiguredProviders(): StorageDriver[] {
    const all: StorageDriver[] = ALL_STORAGE_DRIVERS;
    const configured = all.filter((d) => this.isConfigured(d));
    // preferred first, then other providers; local stays the final fallback
    // unless it is the selected driver.
    const ordered = [this.preferredDriver, ...configured.filter((d) => d !== this.preferredDriver)];
    if (this.preferredDriver !== 'local') {
      const localIndex = ordered.indexOf('local');
      if (localIndex >= 0) {
        ordered.splice(localIndex, 1);
        ordered.push('local');
      }
    }
    if (!ordered.includes('local')) ordered.push('local');
    return [...new Set(ordered)].filter((d) => this.isConfigured(d));
  }

  async getStatusReport() {
    const shared: Record<string, StorageStatusEntry> = await this.statusStore
      .snapshot()
      .catch(() => ({}));
    const providers = ALL_STORAGE_DRIVERS.map((d) => ({
      ...this.status.get(d),
      limits: this.providerLimits[d],
      buckets: isS3Driver(d) ? this.s3Configs(d).length : this.isConfigured(d) ? 1 : 0,
      instances: isS3Driver(d)
        ? this.s3Configs(d).map((config, index) => {
            const entry = shared[`${d}:${index}`];
            return {
              index,
              bucket: config.bucket,
              alias: config.alias,
              successes: entry?.successes ?? 0,
              failures: entry?.failures ?? 0,
              available: entry?.available ?? true,
              lastSuccessAt: entry?.lastSuccessAt,
              lastFailureAt: entry?.lastFailureAt,
              lastError: entry?.lastError,
            };
          })
        : undefined,
    }));
    return {
      preferredDriver: this.preferredDriver,
      localRoot: this.localRoot,
      configuredProviders: this.getConfiguredProviders(),
      providers,
      recentFailures: this.failures.slice(-20),
    };
  }

  private async acquireConcurrency(key: string, limit: number): Promise<void> {
    for (;;) {
      const active = this.localActive.get(key) ?? 0;
      if (active < limit) {
        this.localActive.set(key, active + 1);
        return;
      }
      await this.sleep(25);
    }
  }

  private releaseConcurrency(key: string): void {
    const active = this.localActive.get(key) ?? 0;
    this.localActive.set(key, Math.max(0, active - 1));
  }

  /**
   * Shared token bucket (Redis or memory) for provider RPS, plus a per-process
   * concurrency cap. The shared bucket coordinates instances; concurrency
   * stays local because cross-process leases are not tracked.
   */
  private async withRateLimit<T>(driver: StorageDriver, fn: () => Promise<T>, index = 0): Promise<T> {
    const key = `${driver}:${index}`;
    const limits = this.providerLimits[driver];
    await this.limiter.acquire(key, limits.rps);
    await this.acquireConcurrency(key, limits.concurrency);
    try {
      return await fn();
    } finally {
      this.releaseConcurrency(key);
    }
  }

  private async sleep(ms: number) { await new Promise((r) => setTimeout(r, ms)); }

  private recordSuccess(driver: StorageDriver) {
    const s = this.status.get(driver);
    if (s) { s.successes += 1; s.lastSuccessAt = new Date().toISOString(); s.available = true; s.lastError = undefined; }
  }

  private recordFailure(driver: StorageDriver, operation: 'save' | 'probe', err: any) {
    const message = err?.message || String(err);
    const code = err?.code || err?.name;
    const s = this.status.get(driver);
    if (s) { s.failures += 1; s.lastFailureAt = new Date().toISOString(); s.lastError = message; s.available = false; }
    const event: StorageFailureEvent = { at: new Date().toISOString(), driver, operation, message, code };
    this.failures.push(event);
    if (this.failures.length > this.maxFailures) this.failures.splice(0, this.failures.length - this.maxFailures);
    this.logger.warn(`Storage ${operation} failed for ${driver}: ${message}`);
  }

  private instanceKey(driver: StorageDriver, index: number) {
    return `${driver}:${index}`;
  }

  private async recordInstanceSuccess(driver: StorageDriver, index: number) {
    const key = this.instanceKey(driver, index);
    const bucket = isS3Driver(driver) ? this.s3Config(driver, index).bucket : '';
    await this.statusStore.success(key, bucket).catch((error) => {
      this.logger.warn(`Could not record storage success: ${error?.message || error}`);
    });
  }

  private async recordInstanceFailure(driver: StorageDriver, index: number, err: any) {
    const key = this.instanceKey(driver, index);
    const bucket = isS3Driver(driver) ? this.s3Config(driver, index).bucket : '';
    await this.statusStore
      .failure(key, bucket, err?.message || String(err))
      .catch((error) => {
        this.logger.warn(`Could not record storage failure: ${error?.message || error}`);
      });
  }

  private resolveLocalRoot(configuredRoot: string): string {
    const primary = resolve(configuredRoot || process.cwd());
    if (this.isWritable(primary)) return primary;
    const fallback = resolve(tmpdir(), 'dukaanhub-storage');
    if (this.isWritable(fallback)) {
      this.logger.warn(`Storage root "${primary}" is not writable; falling back to "${fallback}"`);
      return fallback;
    }
    this.logger.warn(`No writable storage root found (tried "${primary}", "${fallback}"). Uploads may fail.`);
    return primary;
  }

  private isWritable(dir: string): boolean {
    try {
      mkdirSync(dir, { recursive: true });
      const probe = join(dir, `.write-probe-${process.pid}-${Date.now()}`);
      writeFileSync(probe, 'ok');
      unlinkSync(probe);
      return true;
    } catch { return false; }
  }

  private driverTag(driver: StorageDriver): string {
    const tags: Record<StorageDriver, string> = { local: 'local', s3: 's3', r2: 'r2', b2: 'b2', supabase: 'supabase', gcs: 'gcs', uploadthing: 'ut' };
    return tags[driver] || driver;
  }

  decodeFileNameToken(filename: string, secret?: string) {
    if (!secret) return null;
    const token = filename.replace(/\.[^.]+$/, '');
    const decoded = decodeFileToken(token, secret);
    return decoded ?? null; // null when format/secret doesn't match
  }

  async saveMedia(
    file: Express.Multer.File,
    kind: 'image' | 'video' | 'document',
    meta?: { creatorId?: string; visibility?: MediaVisibility },
  ): Promise<StoredFile> {
    const ext = this.extFromMime(file.mimetype);
    const providers = this.getConfiguredProviders();
    const visibility: MediaVisibility = meta?.visibility ?? (kind === 'document' ? 'private' : 'public');
    const errors: string[] = [];
    for (const driver of providers) {
      const lim = this.providerLimits[driver];
      // With several buckets, one pass already tries every bucket; cap the
      // outer retries so attempts cannot multiply (buckets × retries).
      const bucketCount = isS3Driver(driver) ? this.s3Configs(driver).length : 1;
      const maxAttempts = bucketCount > 1 ? Math.min(lim.maxRetries + 1, 2) : lim.maxRetries + 1;
      let lastErr: any;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (!meta?.creatorId) throw new Error('creatorId is required for file metadata encoding');
        const token = encodeFileToken({
          v: 1,
          p: this.driverTag(driver),
          ts: Date.now(),
          uid: meta.creatorId,
          n: file.originalname || 'file',
          ext,
          size: file.size,
          type: file.mimetype,
          kind,
        }, meta.creatorId);
        const filename = `${token}${ext}`;
        const key = `${visibility}/media/${kind}/${filename}`;
        try {
          // S3-compatible writes apply the limiter per bucket inside
          // saveToS3Compatible; other drivers acquire it once here.
          const stored = isS3Driver(driver)
            ? await this.saveToDriver(driver, file, key, filename, visibility)
            : await this.withRateLimit(driver, () =>
                this.saveToDriver(driver, file, key, filename, visibility),
              );
          this.recordSuccess(driver);
          const replicas = await this.replicate(file, key, filename, visibility, stored);
          return { ...stored, replicas };
        } catch (err: any) {
          lastErr = err;
          this.recordFailure(driver, 'save', err);
          const retryable = isRetryableStorageError(err);
          if (attempt < maxAttempts - 1 && retryable) {
            const backoff = lim.baseBackoffMs * Math.pow(2, attempt);
            await this.sleep(Math.min(backoff, 5000));
            continue;
          }
          break;
        }
      }
      errors.push(`${driver}: ${lastErr?.message || lastErr}`);
    }
    throw new Error(`All configured storage providers failed. ${errors.join(' | ')}`);
  }

  private async saveToDriver(
    driver: StorageDriver,
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    if (isS3Driver(driver)) return this.saveToS3Compatible(driver, file, key, filename, visibility);
    if (driver === 'gcs') return this.saveToGcs(file, key, filename, visibility);
    if (driver === 'uploadthing') return this.saveToUploadThing(file, key, filename, visibility);
    return this.saveToLocal(file, key, filename, visibility);
  }

  /** Writes to one concrete target; `index` matters only for S3 drivers. */
  private async saveToTarget(
    driver: StorageDriver,
    index: number,
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    if (isS3Driver(driver)) {
      return this.saveToS3Compatible(driver, file, key, filename, visibility, index);
    }
    return this.withRateLimit(
      driver,
      () => this.saveToDriver(driver, file, key, filename, visibility),
      0,
    );
  }

  /** Resolves `STORAGE_REPLICATE_TO` entries (`driver` or `driver:alias`). */
  private replicationTargets(primary: StoredFile): Array<{ driver: StorageDriver; index: number }> {
    const targets: Array<{ driver: StorageDriver; index: number }> = [];
    for (const raw of this.replicateTo) {
      const [name, selector] = raw.split(':');
      const driver = name.trim() as StorageDriver;
      if (!ALL_STORAGE_DRIVERS.includes(driver)) {
        this.logger.warn(`Ignoring replica target "${raw}": unknown driver`);
        continue;
      }

      let index = 0;
      if (isS3Driver(driver) && selector) {
        const configs = this.s3Configs(driver);
        const numeric = Number(selector);
        index = Number.isInteger(numeric)
          ? numeric
          : configs.findIndex((config) => config.alias === selector);
        if (index < 0 || index >= configs.length) {
          this.logger.warn(`Ignoring replica target "${raw}": bucket/alias not configured`);
          continue;
        }
      }

      if (!this.isConfigured(driver)) {
        this.logger.warn(`Ignoring replica target "${raw}": driver not configured`);
        continue;
      }

      const bucket = isS3Driver(driver) ? this.s3Config(driver, index).bucket : '';
      if (driver === primary.driver && bucket === (primary.bucket ?? '')) continue;
      targets.push({ driver, index });
    }
    return targets;
  }

  /** Best-effort copies; a replica failure is reported, never fatal. */
  private async replicate(
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
    primary: StoredFile,
  ): Promise<StorageReplica[]> {
    const results: StorageReplica[] = [];
    for (const target of this.replicationTargets(primary)) {
      const bucket = isS3Driver(target.driver)
        ? this.s3Config(target.driver, target.index).bucket
        : '';
      try {
        const stored = await this.saveToTarget(
          target.driver,
          target.index,
          file,
          key,
          filename,
          visibility,
        );
        results.push({
          driver: target.driver,
          bucket: stored.bucket ?? bucket,
          key: stored.key,
          url: stored.url,
          status: 'ok',
        });
      } catch (error: any) {
        await this.recordInstanceFailure(target.driver, target.index, error);
        this.logger.warn(
          `Replica ${target.driver}:${bucket || target.index} failed: ${error?.message || error}`,
        );
        results.push({
          driver: target.driver,
          bucket,
          key,
          url: null,
          status: 'failed',
          error: error?.message || String(error),
        });
      }
    }
    return results;
  }

  private extFromMime(mime: string): string {
    const map: Record<string, string> = {
      'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif',
      'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
      'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv',
      'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    };
    return map[mime] || '';
  }

  private async saveToLocal(
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    const fullPath = resolve(this.localRoot, key);
    await mkdir(resolve(fullPath, '..'), { recursive: true });
    await writeFile(fullPath, file.buffer);
    const path = `/${key}`;
    const url = visibility === 'public' ? `${this.publicBaseUrl}${path}` : null;
    return {
      filename,
      original_name: file.originalname,
      mime_type: file.mimetype,
      size: file.size,
      url,
      path,
      key,
      driver: 'local',
      visibility,
    };
  }

  /** Effective S3-compatible configs for one driver (own block, then legacy shared). */
  private s3Configs(driver: S3Driver): S3StorageConfig[] {
    return resolveS3Configs(this.s3Compatible, this.preferredDriver, driver);
  }

  /**
   * Config for one bucket index. Reads use index 0 until the bucket is persisted
   * alongside the asset; writes walk every index.
   */
  private s3Config(driver: S3Driver, index = 0): S3StorageConfig {
    return this.s3Configs(driver)[index] ?? EMPTY_S3_CONFIG;
  }

  /** Bucket index for a persisted bucket name; unknown buckets follow policy. */
  private s3Index(driver: S3Driver, bucket?: string | null): number {
    if (!bucket) return 0;
    const index = this.s3Configs(driver).findIndex((config) => config.bucket === bucket);
    if (index < 0) {
      const message = `Bucket "${bucket}" is not configured for ${driver}`;
      if (this.unknownBucketPolicy === 'warn') {
        this.logger.warn(`${message}; using bucket 0`);
        return 0;
      }
      throw new NotFoundException(message);
    }
    return index;
  }

  private async getS3Client(driver: S3Driver, index = 0) {
    const instanceKey = `${driver}:${index}`;
    const existing = this.s3Clients.get(instanceKey);
    if (existing) return existing;
    const { bucket, region, endpoint, accessKeyId, secretAccessKey, forcePathStyle } =
      this.s3Config(driver, index);
    if (!bucket) {
      throw new Error(
        `No bucket configured for "${driver}". Set STORAGE_${driver.toUpperCase()}_BUCKET (or STORAGE_S3_BUCKET for the active driver).`,
      );
    }
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      const S3Client = s3Mod.S3Client;
      const client = new S3Client({
        region: region || 'auto',
        ...(endpoint ? { endpoint } : {}),
        ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
        forcePathStyle,
      });
      client._PutObjectCommand = s3Mod.PutObjectCommand;
      this.s3Clients.set(instanceKey, client);
      return client;
    } catch (err: any) {
      throw new Error('S3-compatible storage driver requires @aws-sdk/client-s3. ' + (err?.message || err));
    }
  }

  private async saveToS3Compatible(
    driver: S3Driver,
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
    onlyIndex?: number,
  ): Promise<StoredFile> {
    const configs = this.s3Configs(driver);
    if (configs.length === 0) {
      throw new Error(
        `No bucket configured for "${driver}". Set STORAGE_${driver.toUpperCase()}_BUCKET (or STORAGE_S3_BUCKET for the active driver).`,
      );
    }

    const indices =
      onlyIndex !== undefined ? [onlyIndex] : configs.map((_config, index) => index);
    let lastError: unknown;
    for (const index of indices) {
      const s3 = configs[index];
      try {
        const client = await this.getS3Client(driver, index);
        const PutObjectCommand = client._PutObjectCommand;
        const prefixedKey = s3.prefix ? `${s3.prefix}/${key}` : key;
        await this.withRateLimit(
          driver,
          () =>
            client.send(
              new PutObjectCommand({
                Bucket: s3.bucket,
                Key: prefixedKey,
                Body: file.buffer,
                ContentType: file.mimetype,
                ...(s3.setObjectAcl ? { ACL: visibility === 'public' ? 'public-read' : 'private' } : {}),
              }),
            ),
          index,
        );
        const path = `/${key}`;
        const url =
          visibility === 'public'
            ? s3.publicBaseUrl
              ? `${s3.publicBaseUrl}/${prefixedKey}`
              : `${this.publicBaseUrl}${path}`
            : null;
        await this.recordInstanceSuccess(driver, index);
        return {
          filename,
          original_name: file.originalname,
          mime_type: file.mimetype,
          size: file.size,
          url,
          path,
          key: prefixedKey,
          driver,
          visibility,
          bucket: s3.bucket,
          bucketAlias: s3.alias,
        };
      } catch (error) {
        lastError = error;
        await this.recordInstanceFailure(driver, index, error);
        const retryable = isRetryableStorageError(error);
        const code = storageErrorCode(error) || 'error';
        this.logger.warn(
          `Bucket "${s3.bucket}" failed for ${driver} (${code}): ${(error as any)?.message || error}${
            retryable || s3.failoverOnAnyError ? '' : ' - not retrying'
          }`,
        );
        if (!retryable && !s3.failoverOnAnyError) throw error;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`All ${driver} buckets failed`);
  }

  private async getGcsBucket() {
    if (this.gcsBucket) return this.gcsBucket;
    if (!this.gcs.bucket) throw new Error('STORAGE_GCS_BUCKET is required when STORAGE_DRIVER=gcs');
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const gcsMod = await dynamicImport('@google-cloud/storage');
      const storage = new gcsMod.Storage({
        ...(this.gcs.projectId ? { projectId: this.gcs.projectId } : {}),
        ...(this.gcs.clientEmail && this.gcs.privateKey ? { credentials: { client_email: this.gcs.clientEmail, private_key: this.gcs.privateKey } } : {}),
      });
      this.gcsBucket = storage.bucket(this.gcs.bucket);
      return this.gcsBucket;
    } catch (err: any) {
      throw new Error('GCS storage driver requires @google-cloud/storage. ' + (err?.message || err));
    }
  }

  private async saveToGcs(
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    const bucket = await this.getGcsBucket();
    const prefixedKey = this.gcs.prefix ? `${this.gcs.prefix}/${key}` : key;
    await bucket.file(prefixedKey).save(file.buffer, {
      contentType: file.mimetype,
      resumable: false,
      ...(visibility === 'private' ? { public: false } : {}),
    });
    const base = this.gcs.publicBaseUrl || `https://storage.googleapis.com/${this.gcs.bucket}`;
    const url = visibility === 'public' ? `${base.replace(/\/$/, '')}/${prefixedKey}` : null;
    return { filename, original_name: file.originalname, mime_type: file.mimetype, size: file.size, url, path: `/${key}`, key: prefixedKey, driver: 'gcs', visibility };
  }

  private async saveToUploadThing(
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    if (!this.uploadthing.token) throw new Error('STORAGE_UPLOADTHING_TOKEN is required when STORAGE_DRIVER=uploadthing');
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const utMod = await dynamicImport('uploadthing/server');
      const utapi = new utMod.UTApi({ token: this.uploadthing.token });
      const blob = new Blob([new Uint8Array(file.buffer)], { type: file.mimetype });
      const utFile = new File([blob], file.originalname || filename, { type: file.mimetype });
      const res = await utapi.uploadFiles(utFile);
      const uploaded = Array.isArray(res) ? res[0] : res;
      if (uploaded?.error) throw new Error(uploaded.error.message || 'UploadThing upload failed');
      const data = uploaded?.data;
      const url = data?.ufsUrl || data?.url || (data?.key ? `https://utfs.io/f/${data.key}` : '');
      if (!url) throw new Error('UploadThing did not return a file URL');
      return {
        filename,
        original_name: file.originalname,
        mime_type: file.mimetype,
        size: file.size,
        url: visibility === 'public' ? url : null,
        path: `/${key}`,
        key,
        driver: 'uploadthing',
        visibility,
      };
    } catch (err: any) {
      if (String(err?.message || '').includes('STORAGE_UPLOADTHING_TOKEN')) throw err;
      throw new Error('UploadThing storage driver requires the "uploadthing" package. ' + (err?.message || err));
    }
  }

  async readObject(driver: StorageDriver, key: string, bucket?: string | null): Promise<Buffer> {
    if (driver === 'local') {
      return readFile(resolve(this.localRoot, key));
    }
    if (isS3Driver(driver)) {
      const index = this.s3Index(driver, bucket);
      const s3 = this.s3Config(driver, index);
      const client = await this.getS3Client(driver, index);
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      const cmd = new s3Mod.GetObjectCommand({ Bucket: s3.bucket, Key: key });
      const res = await client.send(cmd);
      const body = res.Body;
      if (!body) throw new Error('Empty storage object body');
      if (typeof body.transformToByteArray === 'function') {
        return Buffer.from(await body.transformToByteArray());
      }
      const chunks: Buffer[] = [];
      for await (const chunk of body as any) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    }
    if (driver === 'gcs') {
      const bucket = await this.getGcsBucket();
      const [buf] = await bucket.file(key).download();
      return Buffer.from(buf);
    }
    throw new Error(`Reading objects from driver "${driver}" is not supported yet`);
  }

  async getAccessUrl(driver: StorageDriver, key: string, visibility: MediaVisibility, bucket?: string | null): Promise<string | null> {
    if (visibility === 'public') {
      if (driver === 'local') return `${this.publicBaseUrl}/${key}`;
      if (isS3Driver(driver)) {
        const s3 = this.s3Config(driver, this.s3Index(driver, bucket));
        if (s3.publicBaseUrl) return `${s3.publicBaseUrl}/${key}`;
        return `${this.publicBaseUrl}/${key}`;
      }
      if (driver === 'gcs') {
        const base = this.gcs.publicBaseUrl || `https://storage.googleapis.com/${this.gcs.bucket}`;
        return `${base.replace(/\/$/, '')}/${key}`;
      }
      return null;
    }

    if (isS3Driver(driver)) {
      try {
        const index = this.s3Index(driver, bucket);
        const s3 = this.s3Config(driver, index);
        const client = await this.getS3Client(driver, index);
        const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
        const s3Mod = await dynamicImport('@aws-sdk/client-s3');
        const presigner = await dynamicImport('@aws-sdk/s3-request-presigner');
        const cmd = new s3Mod.GetObjectCommand({ Bucket: s3.bucket, Key: key });
        return await presigner.getSignedUrl(client, cmd, { expiresIn: this.privateAccessTtlSeconds });
      } catch {
        return null;
      }
    }

    if (driver === 'gcs') {
      try {
        const bucket = await this.getGcsBucket();
        const [url] = await bucket.file(key).getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + this.privateAccessTtlSeconds * 1000,
        });
        return url;
      } catch {
        return null;
      }
    }

    return null;
  }

  async deleteObject(driver: StorageDriver, key: string, bucket?: string | null): Promise<void> {
    if (driver === 'local') {
      await unlink(resolve(this.localRoot, key)).catch(() => undefined);
      return;
    }
    if (isS3Driver(driver)) {
      const index = this.s3Index(driver, bucket);
      const s3 = this.s3Config(driver, index);
      const client = await this.getS3Client(driver, index);
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      await client.send(new s3Mod.DeleteObjectCommand({ Bucket: s3.bucket, Key: key }));
      return;
    }
    if (driver === 'gcs') {
      const bucket = await this.getGcsBucket();
      await bucket.file(key).delete({ ignoreNotFound: true });
      return;
    }
    if (driver === 'uploadthing') {
      // UploadThing deletion requires file key/id mapping not stored here; best-effort no-op.
      return;
    }
  }

  async objectExists(driver: StorageDriver, key: string, bucket?: string | null): Promise<boolean> {
    if (driver === 'local') {
      try {
        await stat(resolve(this.localRoot, key));
        return true;
      } catch {
        return false;
      }
    }
    if (isS3Driver(driver)) {
      try {
        const index = this.s3Index(driver, bucket);
        const s3 = this.s3Config(driver, index);
        const client = await this.getS3Client(driver, index);
        const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
        const s3Mod = await dynamicImport('@aws-sdk/client-s3');
        await client.send(new s3Mod.HeadObjectCommand({ Bucket: s3.bucket, Key: key }));
        return true;
      } catch {
        return false;
      }
    }
    if (driver === 'gcs') {
      try {
        const bucket = await this.getGcsBucket();
        const [exists] = await bucket.file(key).exists();
        return !!exists;
      } catch {
        return false;
      }
    }
    return false;
  }
}
