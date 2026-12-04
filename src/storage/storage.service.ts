import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeFileToken, decodeFileToken } from './file-token';

export type StorageDriver = 'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing';

export type MediaVisibility = 'public' | 'private';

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
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly preferredDriver: StorageDriver;
  private readonly localRoot: string;
  private readonly publicBaseUrl: string;
  private readonly privateAccessTtlSeconds: number;
  private readonly s3: {
    bucket: string; region: string; endpoint: string; accessKeyId: string; secretAccessKey: string;
    forcePathStyle: boolean; publicBaseUrl: string; prefix: string; setObjectAcl: boolean;
  };
  private readonly gcs: {
    bucket: string; projectId: string; clientEmail: string; privateKey: string; publicBaseUrl: string; prefix: string;
  };
  private readonly uploadthing: { token: string; appId: string; publicBaseUrl: string };
  private s3Client: any = null;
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
  private readonly limiterState = new Map<StorageDriver, { active: number; tokens: number; lastRefill: number }>();

  constructor(private readonly config: ConfigService) {
    const driver = this.config.get<string>('storage.driver');
    this.preferredDriver = (['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as const).includes(driver as any)
      ? (driver as StorageDriver) : 'local';
    const configuredRoot = (this.config.get<string>('storage.localRoot') || '').trim();
    this.publicBaseUrl = (this.config.get<string>('publicBaseUrl') ?? '').replace(/\/$/, '');
    this.privateAccessTtlSeconds = Math.max(60, Number(this.config.get<number>('storage.privateAccessTtlSeconds') ?? 300));
    this.s3 = {
      bucket: this.config.get<string>('storage.s3.bucket') ?? '',
      region: this.config.get<string>('storage.s3.region') ?? '',
      endpoint: this.config.get<string>('storage.s3.endpoint') ?? '',
      accessKeyId: this.config.get<string>('storage.s3.accessKeyId') ?? '',
      secretAccessKey: this.config.get<string>('storage.s3.secretAccessKey') ?? '',
      forcePathStyle: this.config.get<boolean>('storage.s3.forcePathStyle') === true,
      publicBaseUrl: (this.config.get<string>('storage.s3.publicBaseUrl') ?? '').replace(/\/$/, ''),
      prefix: (this.config.get<string>('storage.s3.prefix') ?? '').replace(/^\/+|\/+$/g, ''),
      setObjectAcl: this.config.get<boolean>('storage.s3.setObjectAcl') === true,
    };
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
    this.initStatus();
  }

  getDriver() { return this.preferredDriver; }
  getLocalRoot() { return this.localRoot; }

  private initStatus() {
    for (const driver of ['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as StorageDriver[]) {
      const configured = this.isConfigured(driver);
      this.status.set(driver, { driver, configured, available: configured, failures: 0, successes: 0 });
    }
  }

  private isConfigured(driver: StorageDriver): boolean {
    if (driver === 'local') return true;
    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) return !!this.s3.bucket;
    if (driver === 'gcs') return !!this.gcs.bucket;
    if (driver === 'uploadthing') return !!this.uploadthing.token;
    return false;
  }

  getConfiguredProviders(): StorageDriver[] {
    const all: StorageDriver[] = ['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'];
    const configured = all.filter((d) => this.isConfigured(d));
    // preferred first, then others, local last as final fallback unless preferred
    const ordered = [this.preferredDriver, ...configured.filter((d) => d !== this.preferredDriver)];
    // ensure local is included as ultimate fallback
    if (!ordered.includes('local')) ordered.push('local');
    return [...new Set(ordered)].filter((d) => this.isConfigured(d));
  }

  getStatusReport() {
    const providers = (['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as StorageDriver[]).map((d) => ({
      ...this.status.get(d),
      limits: this.providerLimits[d],
    }));
    return {
      preferredDriver: this.preferredDriver,
      localRoot: this.localRoot,
      configuredProviders: this.getConfiguredProviders(),
      providers,
      recentFailures: this.failures.slice(-20),
    };
  }

  private getLimiter(driver: StorageDriver) {
    let s = this.limiterState.get(driver);
    if (!s) { s = { active: 0, tokens: this.providerLimits[driver].rps, lastRefill: Date.now() }; this.limiterState.set(driver, s); }
    return s;
  }

  private async acquireLimit(driver: StorageDriver): Promise<void> {
    const lim = this.providerLimits[driver];
    const state = this.getLimiter(driver);
    while (true) {
      const now = Date.now();
      const elapsed = Math.max(0, now - state.lastRefill);
      if (elapsed >= 1000) { state.tokens = lim.rps; state.lastRefill = now; }
      if (state.active < lim.concurrency && state.tokens > 0) {
        state.active += 1;
        state.tokens -= 1;
        return;
      }
      const waitMs = state.tokens <= 0 ? Math.max(25, 1000 - elapsed) : 25;
      await this.sleep(Math.min(waitMs, 250));
    }
  }

  private releaseLimit(driver: StorageDriver) {
    const state = this.getLimiter(driver);
    state.active = Math.max(0, state.active - 1);
  }

  private async withRateLimit<T>(driver: StorageDriver, fn: () => Promise<T>): Promise<T> {
    await this.acquireLimit(driver);
    try { return await fn(); } finally { this.releaseLimit(driver); }
  }

  private isRetryableStorageError(err: any): boolean {
    const msg = String(err?.message || err || '').toLowerCase();
    const code = String(err?.code || err?.statusCode || err?.$metadata?.httpStatusCode || '');
    return ['429', '503', '500', '502', '504'].includes(code) ||
      /rate.?limit|too many|slowdown|throttl|timeout|temporar|econnreset|enotfound|eai_again|quota|storage.?full|insufficient.?storage|enospc/.test(msg);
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
      let lastErr: any;
      for (let attempt = 0; attempt <= lim.maxRetries; attempt++) {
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
          const stored = await this.withRateLimit(driver, () =>
            this.saveToDriver(driver, file, key, filename, visibility),
          );
          this.recordSuccess(driver);
          return stored;
        } catch (err: any) {
          lastErr = err;
          this.recordFailure(driver, 'save', err);
          const retryable = this.isRetryableStorageError(err);
          if (attempt < lim.maxRetries && retryable) {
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
    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) return this.saveToS3Compatible(driver, file, key, filename, visibility);
    if (driver === 'gcs') return this.saveToGcs(file, key, filename, visibility);
    if (driver === 'uploadthing') return this.saveToUploadThing(file, key, filename, visibility);
    return this.saveToLocal(file, key, filename, visibility);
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

  private async getS3Client() {
    if (this.s3Client) return this.s3Client;
    const { bucket, region, endpoint, accessKeyId, secretAccessKey, forcePathStyle } = this.s3;
    if (!bucket) throw new Error('STORAGE_S3_BUCKET is required for S3-compatible storage drivers');
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      const S3Client = s3Mod.S3Client;
      this.s3Client = new S3Client({
        region: region || 'auto',
        ...(endpoint ? { endpoint } : {}),
        ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
        forcePathStyle,
      });
      this.s3Client._PutObjectCommand = s3Mod.PutObjectCommand;
      return this.s3Client;
    } catch (err: any) {
      throw new Error('S3-compatible storage driver requires @aws-sdk/client-s3. ' + (err?.message || err));
    }
  }

  private async saveToS3Compatible(
    driver: StorageDriver,
    file: Express.Multer.File,
    key: string,
    filename: string,
    visibility: MediaVisibility,
  ): Promise<StoredFile> {
    const client = await this.getS3Client();
    const PutObjectCommand = client._PutObjectCommand;
    const prefixedKey = this.s3.prefix ? `${this.s3.prefix}/${key}` : key;
    await client.send(
      new PutObjectCommand({
        Bucket: this.s3.bucket,
        Key: prefixedKey,
        Body: file.buffer,
        ContentType: file.mimetype,
        ...(this.s3.setObjectAcl ? { ACL: visibility === 'public' ? 'public-read' : 'private' } : {}),
      }),
    );
    const path = `/${key}`;
    const url =
      visibility === 'public'
        ? this.s3.publicBaseUrl
          ? `${this.s3.publicBaseUrl}/${prefixedKey}`
          : `${this.publicBaseUrl}${path}`
        : null;
    return { filename, original_name: file.originalname, mime_type: file.mimetype, size: file.size, url, path, key: prefixedKey, driver, visibility };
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

  async readObject(driver: StorageDriver, key: string): Promise<Buffer> {
    if (driver === 'local') {
      return readFile(resolve(this.localRoot, key));
    }
    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) {
      const client = await this.getS3Client();
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      const cmd = new s3Mod.GetObjectCommand({ Bucket: this.s3.bucket, Key: key });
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

  async getAccessUrl(driver: StorageDriver, key: string, visibility: MediaVisibility): Promise<string | null> {
    if (visibility === 'public') {
      if (driver === 'local') return `${this.publicBaseUrl}/${key}`;
      if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) {
        if (this.s3.publicBaseUrl) return `${this.s3.publicBaseUrl}/${key}`;
        return `${this.publicBaseUrl}/${key}`;
      }
      if (driver === 'gcs') {
        const base = this.gcs.publicBaseUrl || `https://storage.googleapis.com/${this.gcs.bucket}`;
        return `${base.replace(/\/$/, '')}/${key}`;
      }
      return null;
    }

    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) {
      try {
        const client = await this.getS3Client();
        const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
        const s3Mod = await dynamicImport('@aws-sdk/client-s3');
        const presigner = await dynamicImport('@aws-sdk/s3-request-presigner');
        const cmd = new s3Mod.GetObjectCommand({ Bucket: this.s3.bucket, Key: key });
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

  async deleteObject(driver: StorageDriver, key: string): Promise<void> {
    if (driver === 'local') {
      await unlink(resolve(this.localRoot, key)).catch(() => undefined);
      return;
    }
    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) {
      const client = await this.getS3Client();
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
      const s3Mod = await dynamicImport('@aws-sdk/client-s3');
      await client.send(new s3Mod.DeleteObjectCommand({ Bucket: this.s3.bucket, Key: key }));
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

  async objectExists(driver: StorageDriver, key: string): Promise<boolean> {
    if (driver === 'local') {
      try {
        await stat(resolve(this.localRoot, key));
        return true;
      } catch {
        return false;
      }
    }
    if (['s3', 'r2', 'b2', 'supabase'].includes(driver)) {
      try {
        const client = await this.getS3Client();
        const dynamicImport = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<any>;
        const s3Mod = await dynamicImport('@aws-sdk/client-s3');
        await client.send(new s3Mod.HeadObjectCommand({ Bucket: this.s3.bucket, Key: key }));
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
