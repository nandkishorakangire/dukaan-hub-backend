import { selectCacheEvictions } from './cache-prune';

const entry = (path: string, size: number, mtimeMs: number) => ({ path, size, mtimeMs });

describe('selectCacheEvictions', () => {
  it('does nothing when the cache is under the cap or the cap is disabled', () => {
    expect(selectCacheEvictions([entry('a', 10, 1)], 100)).toEqual([]);
    expect(selectCacheEvictions([entry('a', 10, 1)], 0)).toEqual([]);
  });

  it('evicts oldest first until under 90% of the cap', () => {
    const entries = [
      entry('newest', 100, 5),
      entry('oldest', 100, 1),
      entry('middle', 100, 3),
      entry('second', 100, 2),
      entry('fourth', 100, 4),
    ];
    // total 500, cap 250 -> target 225: evict oldest (100), second (100), middle (100) -> 200
    expect(selectCacheEvictions(entries, 250)).toEqual(['oldest', 'second', 'middle']);
  });

  it('keeps the newest file even when it alone exceeds the cap', () => {
    expect(selectCacheEvictions([entry('only', 1000, 1)], 10)).toEqual([]);
  });
});
