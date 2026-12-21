export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  /** Consecutive failures before the circuit opens. */
  failureThreshold?: number;
  /** How long to stay open before allowing a probe. */
  cooldownMs?: number;
  now?: () => number;
}

/**
 * Small circuit breaker for upstream fetches. While open, callers fail fast
 * instead of piling up timeouts against a dead origin; after the cooldown one
 * probe is allowed, and its result closes or reopens the circuit.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private state: CircuitState = 'closed';
  private probeInFlight = false;

  constructor(private readonly options: CircuitBreakerOptions = {}) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private threshold(): number {
    return this.options.failureThreshold ?? 5;
  }

  private cooldown(): number {
    return this.options.cooldownMs ?? 30_000;
  }

  getState(): CircuitState {
    if (this.state === 'open' && this.now() - this.openedAt >= this.cooldown()) {
      return 'half-open';
    }
    return this.state;
  }

  canRequest(): boolean {
    if (this.state === 'open') {
      if (this.now() - this.openedAt < this.cooldown()) return false;
      this.state = 'half-open';
      this.probeInFlight = false;
    }
    if (this.state === 'half-open') {
      if (this.probeInFlight) return false;
      this.probeInFlight = true;
      return true;
    }
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.state = 'closed';
    this.probeInFlight = false;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.state === 'half-open' || this.failures >= this.threshold()) {
      this.state = 'open';
      this.openedAt = this.now();
      this.probeInFlight = false;
    }
  }
}
