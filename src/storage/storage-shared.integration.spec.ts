import { createRedisSharedState } from './storage-shared';

/**
 * Real Redis integration test. Skipped unless REDIS_URL is set:
 *
 *   docker compose up -d redis
 *   REDIS_URL=redis://127.0.0.1:6379/0 npx jest src/storage/storage-shared.integration.spec.ts
 */
const redisUrl = process.env.REDIS_URL;
const enabled = Boolean(redisUrl);

jest.setTimeout(30000);

(enabled ? describe : describe.skip)('shared storage state on Redis', () => {
  it('coordinates limits and health across store instances', async () => {
    const first = await createRedisSharedState(redisUrl as string);
    const second = await createRedisSharedState(redisUrl as string);
    const id = `it-${Date.now()}`;

    try {
      await first.limiter.acquire(id, 100);
      await second.limiter.acquire(id, 100);

      await first.status.success(`${id}:0`, 'bucket-a');
      await second.status.failure(`${id}:1`, 'bucket-b', 'upstream down');

      await first.counters.increment('cdn.requests');
      await second.counters.increment('cdn.requests');
      expect((await first.counters.snapshot())['cdn.requests']).toBe(2);

      const release = await first.locks.acquire(`cdn:${id}`, 5000);
      expect(release).not.toBeNull();
      expect(await second.locks.acquire(`cdn:${id}`, 5000)).toBeNull();
      await release!();
      expect(await second.locks.acquire(`cdn:${id}`, 5000)).not.toBeNull();

      const snapshot = await first.status.snapshot();
      expect(snapshot[`${id}:0`]).toMatchObject({
        bucket: 'bucket-a',
        successes: 1,
        available: true,
      });
      expect(snapshot[`${id}:1`]).toMatchObject({
        bucket: 'bucket-b',
        failures: 1,
        available: false,
        lastError: 'upstream down',
      });
    } finally {
      await first.close();
      await second.close();
    }
  });
});
