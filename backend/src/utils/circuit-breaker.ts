/**
 * Circuit Breaker
 * Uses KV storage for state, shared across Worker isolates.
 *
 * Note: KV is eventually consistent — read-then-write is not atomic.
 * Under high concurrency, failureCount may be underestimated, causing
 * slight delay before the CB trips. This is a best-effort protection
 * mechanism and this limitation is acceptable.
 */

interface CircuitBreakerState {
  state: 'closed' | 'open' | 'half-open';
  failureCount: number;
  lastFailureAt: number;
  openedAt: number;
}

interface CircuitBreakerConfig {
  threshold: number;   // Number of consecutive failures before tripping Open
  resetMs: number;     // Cooldown duration in Open state
}

const KV_KEY = 'circuit:workers-ai';
const KV_TTL = 300; // Auto-reset after 5 minutes of inactivity

const DEFAULT_STATE: CircuitBreakerState = {
  state: 'closed',
  failureCount: 0,
  lastFailureAt: 0,
  openedAt: 0,
};

export class CircuitBreaker {
  private kv: KVNamespace;
  private config: CircuitBreakerConfig;

  constructor(kv: KVNamespace, config: CircuitBreakerConfig) {
    this.kv = kv;
    this.config = config;
  }

  /**
   * Check Circuit Breaker state to decide whether to allow the request.
   * @returns 'allow' | 'reject' | 'probe' (Half-Open probe)
   */
  async checkState(): Promise<{ action: 'allow' | 'reject' | 'probe'; state: CircuitBreakerState }> {
    const current = await this.loadState();

    if (current.state === 'closed') {
      return { action: 'allow', state: current };
    }

    if (current.state === 'open') {
      const elapsed = Date.now() - current.openedAt;
      if (elapsed >= this.config.resetMs) {
        // Cooldown elapsed — transition to Half-Open
        const updated: CircuitBreakerState = { ...current, state: 'half-open' };
        await this.saveState(updated);
        return { action: 'probe', state: updated };
      }
      return { action: 'reject', state: current };
    }

    // half-open: allow probe
    return { action: 'probe', state: current };
  }

  /** Workers AI call succeeded */
  async recordSuccess(): Promise<void> {
    const current = await this.loadState();
    const updated: CircuitBreakerState = {
      ...DEFAULT_STATE, // Reset to closed
    };

    // Only persist if state actually changed
    if (current.state !== 'closed' || current.failureCount > 0) {
      await this.saveState(updated);
    }
  }

  /** Workers AI call failed (exception or TimeoutError) */
  async recordFailure(): Promise<{ transitioned: boolean; newState: CircuitBreakerState }> {
    const current = await this.loadState();
    const now = Date.now();

    if (current.state === 'half-open') {
      // Half-Open probe failed → back to Open
      const updated: CircuitBreakerState = {
        state: 'open',
        failureCount: current.failureCount + 1,
        lastFailureAt: now,
        openedAt: now,
      };
      await this.saveState(updated);
      return { transitioned: true, newState: updated };
    }

    // Closed state
    const newCount = current.failureCount + 1;
    if (newCount >= this.config.threshold) {
      // Trip to Open
      const updated: CircuitBreakerState = {
        state: 'open',
        failureCount: newCount,
        lastFailureAt: now,
        openedAt: now,
      };
      await this.saveState(updated);
      return { transitioned: true, newState: updated };
    }

    // Below threshold — increment failure count
    const updated: CircuitBreakerState = {
      ...current,
      failureCount: newCount,
      lastFailureAt: now,
    };
    await this.saveState(updated);
    return { transitioned: false, newState: updated };
  }

  private async loadState(): Promise<CircuitBreakerState> {
    try {
      const raw = await this.kv.get(KV_KEY);
      if (!raw) return { ...DEFAULT_STATE };
      return JSON.parse(raw) as CircuitBreakerState;
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  private async saveState(state: CircuitBreakerState): Promise<void> {
    await this.kv.put(KV_KEY, JSON.stringify(state), { expirationTtl: KV_TTL });
  }
}
