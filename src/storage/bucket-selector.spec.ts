import { selectBucketOrder, selectEligibleBuckets } from './bucket-selector';

describe('selectBucketOrder', () => {
  it('handles empty and single-bucket cases', () => {
    expect(selectBucketOrder(0, 'round-robin', 5)).toEqual([]);
    expect(selectBucketOrder(1, 'weighted', 5, [3])).toEqual([0]);
  });

  it('keeps config order for ordered', () => {
    expect(selectBucketOrder(3, 'ordered', 7)).toEqual([0, 1, 2]);
  });

  it('rotates for round-robin', () => {
    expect(selectBucketOrder(3, 'round-robin', 0)).toEqual([0, 1, 2]);
    expect(selectBucketOrder(3, 'round-robin', 1)).toEqual([1, 2, 0]);
    expect(selectBucketOrder(3, 'round-robin', 4)).toEqual([1, 2, 0]);
  });

  it('maps the counter into weight ranges', () => {
    // weights [1, 3]: slot 0 -> bucket 0; slots 1-3 -> bucket 1
    expect(selectBucketOrder(2, 'weighted', 0, [1, 3])).toEqual([0, 1]);
    expect(selectBucketOrder(2, 'weighted', 1, [1, 3])).toEqual([1, 0]);
    expect(selectBucketOrder(2, 'weighted', 3, [1, 3])).toEqual([1, 0]);
    expect(selectBucketOrder(2, 'weighted', 4, [1, 3])).toEqual([0, 1]);
  });

  it('treats invalid weights as 1', () => {
    expect(selectBucketOrder(2, 'weighted', 1, [0, -2])).toEqual([1, 0]);
  });
});

describe('selectEligibleBuckets', () => {
  it('skips buckets that would exceed their quota', () => {
    expect(selectEligibleBuckets([0, 1, 2], [1000, 1000, 0], [900, 0, 0], 200)).toEqual([1, 2]);
  });

  it('returns nothing when all buckets are full and policy is fail', () => {
    expect(selectEligibleBuckets([0, 1], [100, 100], [100, 100], 1)).toEqual([]);
  });

  it('keeps the order when policy is overflow', () => {
    expect(selectEligibleBuckets([1, 0], [100, 100], [100, 100], 1, 'overflow')).toEqual([1, 0]);
  });

  it('treats quota 0 as unlimited', () => {
    expect(selectEligibleBuckets([0], [0], [10_000], 10_000)).toEqual([0]);
  });
});
