/**
 * In-memory per-IP rate limiter. Limits are per process/instance, not shared
 * across Railway replicas. Suitable for public endpoints that need a coarse
 * abuse cap without Redis.
 */
export type IpRateLimiterOptions = {
  maxPerWindow: number;
  windowMs: number;
  maxTrackedIps?: number;
};

export class IpRateLimiter {
  private readonly recentByIp = new Map<string, number[]>();
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly maxTrackedIps: number;

  constructor(options: IpRateLimiterOptions) {
    this.maxPerWindow = options.maxPerWindow;
    this.windowMs = options.windowMs;
    this.maxTrackedIps = options.maxTrackedIps ?? 5_000;
  }

  /**
   * Record an attempt for `ip`. Returns true when the caller should be rejected (429).
   * Successful (under-limit) calls consume a slot.
   */
  isLimited(ip: string, now = Date.now()): boolean {
    const key = ip || 'unknown';
    if (this.recentByIp.size > this.maxTrackedIps) {
      for (const [trackedIp, times] of this.recentByIp) {
        if (!times.some((t) => now - t <= this.windowMs)) {
          this.recentByIp.delete(trackedIp);
        }
      }
    }
    const next = (this.recentByIp.get(key) ?? []).filter((t) => now - t <= this.windowMs);
    if (next.length >= this.maxPerWindow) {
      this.recentByIp.set(key, next);
      return true;
    }
    next.push(now);
    this.recentByIp.set(key, next);
    return false;
  }

  /** Test helper: drop all tracked IPs. */
  reset(): void {
    this.recentByIp.clear();
  }
}

export function createIpRateLimiter(options: IpRateLimiterOptions): IpRateLimiter {
  return new IpRateLimiter(options);
}
