/**
 * Shared storage state (rate limits + per-bucket health).
 *
 * The in-memory implementations are the default and are correct for a single
 * process. When `STORAGE_SHARED_STATE=redis` and `REDIS_URL` are set, the Redis
 * implementations coordinate token buckets and bucket health across instances.
 *
 * The Redis client is optional (`ioredis`) and loaded dynamically, like the
 * S3/GCS/UploadThing dependencies.
 */
import { randomUUID } from 'node:crypto';

export interface StorageLimiter {
  /** Waits until one request token is available for `key`. */
  acquire(key: string, rps: number): Promise<void>;
}

export interface StorageStatusEntry {
  bucket: string;
  successes: number;
  failures: number;
  available: boolean;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
}

export interface StorageStatusStore {
  success(key: string, bucket: string): Promise<void>;
  failure(key: string, bucket: string, message: string): Promise<void>;
  snapshot(): Promise<Record<string, StorageStatusEntry>>;
}

/** Small shared counters (CDN hits/misses/bytes/errors, ...). */
export interface CounterStore {
  increment(field: string, by?: number): Promise<void>;
  /** Atomically increments and returns the new value (round-robin/weighted selection). */
  next(field: string): Promise<number>;
  /** Current value without incrementing (budget checks). */
  get(field: string): Promise<number>;
  snapshot(): Promise<Record<string, number>>;
}

export type LockRelease = () => Promise<void>;

/** Best-effort distributed lock (used to coordinate cache fills). */
export interface LockStore {
  acquire(key: string, ttlMs: number): Promise<LockRelease | null>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class MemoryLimiter implements StorageLimiter {
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();

  async acquire(key: string, rps: number): Promise<void> {
    for (;;) {
      const now = Date.now();
      let state = this.buckets.get(key);
      if (!state) {
        state = { tokens: rps, lastRefill: now };
        this.buckets.set(key, state);
      }
      const elapsed = Math.max(0, now - state.lastRefill);
      if (elapsed >= 1000) {
        state.tokens = rps;
        state.lastRefill = now;
      }
      if (state.tokens >= 1) {
        state.tokens -= 1;
        return;
      }
      await sleep(Math.min(250, Math.max(25, 1000 - elapsed)));
    }
  }
}

export class MemoryStatusStore implements StorageStatusStore {
  private readonly entries = new Map<string, StorageStatusEntry>();

  async success(key: string, bucket: string): Promise<void> {
    const current = this.entries.get(key) ?? {
      bucket,
      successes: 0,
      failures: 0,
      available: true,
    };
    this.entries.set(key, {
      ...current,
      bucket,
      successes: current.successes + 1,
      available: true,
      lastSuccessAt: new Date().toISOString(),
      lastError: undefined,
    });
  }

  async failure(key: string, bucket: string, message: string): Promise<void> {
    const current = this.entries.get(key) ?? {
      bucket,
      successes: 0,
      failures: 0,
      available: true,
    };
    this.entries.set(key, {
      ...current,
      bucket,
      failures: current.failures + 1,
      available: false,
      lastFailureAt: new Date().toISOString(),
      lastError: message.slice(0, 500),
    });
  }

  async snapshot(): Promise<Record<string, StorageStatusEntry>> {
    return Object.fromEntries(
      [...this.entries.entries()].map(([key, value]) => [key, { ...value }]),
    );
  }
}

export class MemoryCounterStore implements CounterStore {
  private readonly values = new Map<string, number>();

  async increment(field: string, by = 1): Promise<void> {
    this.values.set(field, (this.values.get(field) ?? 0) + by);
  }

  async next(field: string): Promise<number> {
    const value = (this.values.get(field) ?? 0) + 1;
    this.values.set(field, value);
    return value;
  }

  async get(field: string): Promise<number> {
    return this.values.get(field) ?? 0;
  }

  async snapshot(): Promise<Record<string, number>> {
    return Object.fromEntries(this.values);
  }
}

export class MemoryLockStore implements LockStore {
  private readonly locks = new Map<string, number>();

  async acquire(key: string, ttlMs: number): Promise<LockRelease | null> {
    const now = Date.now();
    const current = this.locks.get(key);
    if (current !== undefined && current > now) return null;

    const expiresAt = now + ttlMs;
    this.locks.set(key, expiresAt);
    return async () => {
      if (this.locks.get(key) === expiresAt) this.locks.delete(key);
    };
  }
}

/**
 * Token bucket in Lua so refill + take is atomic across instances.
 * KEYS[1] = bucket key; ARGV = now(ms), rps, ttl(ms).
 */
const LIMITER_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local rps = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then
  tokens = rps
  ts = now
end
local elapsed = math.max(0, now - ts)
tokens = math.min(rps, tokens + (elapsed / 1000.0) * rps)
if tokens >= 1 then
  tokens = tokens - 1
  redis.call('HSET', key, 'tokens', tokens, 'ts', now)
  redis.call('PEXPIRE', key, ttl)
  return 1
end
redis.call('HSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, ttl)
return 0
`;

export class RedisLimiter implements StorageLimiter {
  constructor(private readonly client: any) {}

  async acquire(key: string, rps: number): Promise<void> {
    const ttl = Math.max(5000, Math.ceil(2000 / Math.max(1, rps)) * 1000);
    for (;;) {
      const allowed = await this.client.eval(
        LIMITER_SCRIPT,
        1,
        `storage:rl:${key}`,
        Date.now(),
        rps,
        ttl,
      );
      if (Number(allowed) === 1) return;
      await sleep(50);
    }
  }
}

const STATUS_TTL_SECONDS = 7 * 24 * 3600;

export class RedisStatusStore implements StorageStatusStore {
  constructor(private readonly client: any) {}

  private redisKey(key: string) {
    return `storage:status:${key}`;
  }

  async success(key: string, bucket: string): Promise<void> {
    const redisKey = this.redisKey(key);
    await this.client
      .multi()
      .hset(redisKey, 'bucket', bucket, 'available', '1', 'lastSuccessAt', new Date().toISOString())
      .hincrby(redisKey, 'successes', 1)
      .expire(redisKey, STATUS_TTL_SECONDS)
      .exec();
  }

  async failure(key: string, bucket: string, message: string): Promise<void> {
    const redisKey = this.redisKey(key);
    await this.client
      .multi()
      .hset(
        redisKey,
        'bucket',
        bucket,
        'available',
        '0',
        'lastFailureAt',
        new Date().toISOString(),
        'lastError',
        message.slice(0, 500),
      )
      .hincrby(redisKey, 'failures', 1)
      .expire(redisKey, STATUS_TTL_SECONDS)
      .exec();
  }

  async snapshot(): Promise<Record<string, StorageStatusEntry>> {
    const entries: Record<string, StorageStatusEntry> = {};
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(
        cursor,
        'MATCH',
        'storage:status:*',
        'COUNT',
        200,
      );
      cursor = next;
      for (const redisKey of keys as string[]) {
        const hash = await this.client.hgetall(redisKey);
        entries[redisKey.slice('storage:status:'.length)] = {
          bucket: hash.bucket ?? '',
          successes: Number(hash.successes ?? 0),
          failures: Number(hash.failures ?? 0),
          available: hash.available !== '0',
          lastSuccessAt: hash.lastSuccessAt || undefined,
          lastFailureAt: hash.lastFailureAt || undefined,
          lastError: hash.lastError || undefined,
        };
      }
    } while (cursor !== '0');
    return entries;
  }
}

export class RedisCounterStore implements CounterStore {
  constructor(
    private readonly client: any,
    private readonly key = 'shared:counters',
  ) {}

  async increment(field: string, by = 1): Promise<void> {
    await this.client.hincrby(this.key, field, by);
  }

  async next(field: string): Promise<number> {
    return Number(await this.client.hincrby(this.key, field, 1));
  }

  async get(field: string): Promise<number> {
    return Number((await this.client.hget(this.key, field)) ?? 0);
  }

  async snapshot(): Promise<Record<string, number>> {
    const hash = await this.client.hgetall(this.key);
    return Object.fromEntries(
      Object.entries(hash).map(([field, value]) => [field, Number(value)]),
    );
  }
}

const RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class RedisLockStore implements LockStore {
  constructor(private readonly client: any) {}

  async acquire(key: string, ttlMs: number): Promise<LockRelease | null> {
    const redisKey = `shared:lock:${key}`;
    const value = randomUUID();
    const acquired = await this.client.set(redisKey, value, 'PX', ttlMs, 'NX');
    if (acquired !== 'OK') return null;
    return async () => {
      await this.client.eval(RELEASE_LOCK, 1, redisKey, value).catch(() => undefined);
    };
  }
}

export interface SharedStorageState {
  limiter: StorageLimiter;
  status: StorageStatusStore;
  counters: CounterStore;
  locks: LockStore;
  close: () => Promise<void>;
}

/** Connects to Redis; throws a clear error when `ioredis` is not installed. */
export async function createRedisSharedState(url: string): Promise<SharedStorageState> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<any>;
  const module = await dynamicImport('ioredis').catch(() => {
    throw new Error(
      'STORAGE_SHARED_STATE=redis requires the "ioredis" package (npm install ioredis)',
    );
  });
  const Redis = module.default ?? module.Redis ?? module;
  const client = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
  return {
    limiter: new RedisLimiter(client),
    status: new RedisStatusStore(client),
    counters: new RedisCounterStore(client),
    locks: new RedisLockStore(client),
    close: async () => {
      await client.quit().catch(() => client.disconnect());
    },
  };
}
