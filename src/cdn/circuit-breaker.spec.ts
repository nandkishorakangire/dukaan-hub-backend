import { CircuitBreaker } from './circuit-breaker';

describe('CircuitBreaker', () => {
  let now: number;
  const make = () => new CircuitBreaker({ failureThreshold: 2, cooldownMs: 1000, now: () => now });

  beforeEach(() => {
    now = 1000;
  });

  it('opens after the failure threshold and fails fast', () => {
    const breaker = make();
    breaker.recordFailure();
    expect(breaker.getState()).toBe('closed');
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    expect(breaker.canRequest()).toBe(false);
  });

  it('allows one probe after the cooldown', () => {
    const breaker = make();
    breaker.recordFailure();
    breaker.recordFailure();
    now += 1001;
    expect(breaker.getState()).toBe('half-open');
    expect(breaker.canRequest()).toBe(true);
    expect(breaker.canRequest()).toBe(false);
  });

  it('closes on a successful probe and reopens on a failed one', () => {
    const first = make();
    first.recordFailure();
    first.recordFailure();
    now += 1001;
    first.canRequest();
    first.recordSuccess();
    expect(first.getState()).toBe('closed');

    const second = make();
    second.recordFailure();
    second.recordFailure();
    now += 1001;
    second.canRequest();
    second.recordFailure();
    expect(second.getState()).toBe('open');
  });
});
