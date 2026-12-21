import {
  MemoryCounterStore,
  MemoryLimiter,
  MemoryLockStore,
  MemoryStatusStore,
} from './storage-shared';

describe('MemoryLimiter', () => {
  it('resolves when a token is available', async () => {
    const limiter = new MemoryLimiter();
    await expect(limiter.acquire('s3:0', 100)).resolves.toBeUndefined();
  });

  it('keeps separate buckets per key', async () => {
    const limiter = new MemoryLimiter();
    await limiter.acquire('s3:0', 100);
    await limiter.acquire('s3:1', 100);
    await expect(limiter.acquire('s3:0', 100)).resolves.toBeUndefined();
  });
});

describe('MemoryStatusStore', () => {
  it('tracks successes and failures per instance', async () => {
    const store = new MemoryStatusStore();
    await store.success('s3:0', 'bucket-a');
    await store.success('s3:0', 'bucket-a');
    await store.failure('s3:1', 'bucket-b', 'upstream down');

    const snapshot = await store.snapshot();
    expect(snapshot['s3:0']).toMatchObject({
      bucket: 'bucket-a',
      successes: 2,
      failures: 0,
      available: true,
    });
    expect(snapshot['s3:1']).toMatchObject({
      bucket: 'bucket-b',
      successes: 0,
      failures: 1,
      available: false,
      lastError: 'upstream down',
    });
  });

  it('returns copies so callers cannot mutate the store', async () => {
    const store = new MemoryStatusStore();
    await store.success('s3:0', 'bucket-a');
    const snapshot = await store.snapshot();
    snapshot['s3:0'].successes = 99;
    expect((await store.snapshot())['s3:0'].successes).toBe(1);
  });
});

describe('MemoryCounterStore', () => {
  it('increments fields and snapshots them', async () => {
    const store = new MemoryCounterStore();
    await store.increment('cdn.requests');
    await store.increment('cdn.requests');
    await store.increment('cdn.bytes', 512);
    expect(await store.snapshot()).toEqual({ 'cdn.requests': 2, 'cdn.bytes': 512 });
  });
});

describe('MemoryLockStore', () => {
  it('grants one holder at a time and releases', async () => {
    const store = new MemoryLockStore();
    const release = await store.acquire('cdn:key', 1000);
    expect(release).not.toBeNull();
    expect(await store.acquire('cdn:key', 1000)).toBeNull();
    await release!();
    expect(await store.acquire('cdn:key', 1000)).not.toBeNull();
  });

  it('lets a lock expire', async () => {
    const store = new MemoryLockStore();
    await store.acquire('cdn:key', 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await store.acquire('cdn:key', 1000)).not.toBeNull();
  });
});
