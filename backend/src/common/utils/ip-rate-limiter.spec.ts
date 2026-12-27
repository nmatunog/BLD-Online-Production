import { createIpRateLimiter } from './ip-rate-limiter';

describe('IpRateLimiter', () => {
  it('allows up to maxPerWindow attempts then returns limited', () => {
    const limiter = createIpRateLimiter({ maxPerWindow: 3, windowMs: 60_000 });
    const now = 1_000_000;
    expect(limiter.isLimited('1.1.1.1', now)).toBe(false);
    expect(limiter.isLimited('1.1.1.1', now + 1)).toBe(false);
    expect(limiter.isLimited('1.1.1.1', now + 2)).toBe(false);
    expect(limiter.isLimited('1.1.1.1', now + 3)).toBe(true);
  });

  it('resets after the window', () => {
    const limiter = createIpRateLimiter({ maxPerWindow: 2, windowMs: 1_000 });
    const now = 5_000;
    expect(limiter.isLimited('2.2.2.2', now)).toBe(false);
    expect(limiter.isLimited('2.2.2.2', now + 10)).toBe(false);
    expect(limiter.isLimited('2.2.2.2', now + 20)).toBe(true);
    expect(limiter.isLimited('2.2.2.2', now + 1_001)).toBe(false);
  });

  it('tracks IPs independently', () => {
    const limiter = createIpRateLimiter({ maxPerWindow: 1, windowMs: 60_000 });
    const now = 9_000;
    expect(limiter.isLimited('a', now)).toBe(false);
    expect(limiter.isLimited('a', now)).toBe(true);
    expect(limiter.isLimited('b', now)).toBe(false);
  });
});
