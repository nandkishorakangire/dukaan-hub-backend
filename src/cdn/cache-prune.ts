export interface CacheEntry {
  path: string;
  size: number;
  mtimeMs: number;
}

/**
 * Chooses the oldest cache files to delete until the cache fits `maxBytes`.
 *
 * Keeps at least one file (the newest) and prunes to 90% of the cap so every
 * write doesn't trigger another prune.
 */
export function selectCacheEvictions(entries: CacheEntry[], maxBytes: number): string[] {
  if (maxBytes <= 0) return [];
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (total <= maxBytes) return [];

  const target = Math.floor(maxBytes * 0.9);
  const oldestFirst = [...entries].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const evicted: string[] = [];
  let remaining = total;

  while (remaining > target && oldestFirst.length > 1) {
    const oldest = oldestFirst.shift();
    if (!oldest) break;
    evicted.push(oldest.path);
    remaining -= oldest.size;
  }
  return evicted;
}
