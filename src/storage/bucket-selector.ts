export type BucketStrategy = 'ordered' | 'round-robin' | 'weighted';

/**
 * Returns the bucket indices in the order a write should try them.
 *
 * `ordered` keeps config order (deterministic). `round-robin` rotates by the
 * shared write counter. `weighted` maps the counter into a weight range, so a
 * bucket with weight 3 receives three times the first attempts. The remaining
 * buckets stay as failover candidates.
 */
export type QuotaPolicy = 'fail' | 'overflow';

/**
 * Filters a bucket order by remaining quota.
 *
 * A quota of 0 means unlimited. When every bucket is full, `overflow` keeps
 * the original order (accept provider overage) while `fail` returns empty so
 * the caller can reject the write.
 */
export function selectEligibleBuckets(
  order: number[],
  quotas: number[],
  used: number[],
  incomingBytes: number,
  policy: QuotaPolicy = 'fail',
): number[] {
  const eligible = order.filter((index) => {
    const quota = Number(quotas[index] ?? 0);
    if (quota <= 0) return true;
    return Number(used[index] ?? 0) + Math.max(0, incomingBytes) <= quota;
  });
  if (eligible.length > 0) return eligible;
  return policy === 'overflow' ? order : [];
}

export function selectBucketOrder(
  count: number,
  strategy: BucketStrategy,
  counter: number,
  weights: number[] = [],
): number[] {
  if (count <= 0) return [];
  const indices = Array.from({ length: count }, (_value, index) => index);
  if (count === 1 || strategy === 'ordered') return indices;

  const safeCounter = Number.isFinite(counter) ? Math.max(0, Math.floor(counter)) : 0;

  if (strategy === 'round-robin') {
    const start = safeCounter % count;
    return [...indices.slice(start), ...indices.slice(0, start)];
  }

  const normalized = indices.map((index) =>
    Math.max(1, Math.round(Number(weights[index]) || 1)),
  );
  const total = normalized.reduce((sum, weight) => sum + weight, 0);
  const slot = safeCounter % total;

  let first = 0;
  let accumulated = 0;
  for (const index of indices) {
    accumulated += normalized[index];
    if (slot < accumulated) {
      first = index;
      break;
    }
  }

  return [first, ...indices.filter((index) => index !== first)];
}
