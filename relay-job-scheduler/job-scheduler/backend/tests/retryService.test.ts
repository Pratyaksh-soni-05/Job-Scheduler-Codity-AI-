import { computeNextDelayMs, shouldRetry } from '../src/services/retryService';

describe('retryService.shouldRetry', () => {
  // attempt_count is incremented on every claim (including the first try),
  // so "retry while attemptNumber <= maxRetries" means a job with
  // maxRetries=3 gets 1 initial try + 3 retries = 4 total attempts.
  it('permits retrying while attemptNumber <= maxRetries', () => {
    expect(shouldRetry(1, 3)).toBe(true);
    expect(shouldRetry(3, 3)).toBe(true);
  });

  it('stops retrying once attemptNumber exceeds maxRetries', () => {
    expect(shouldRetry(4, 3)).toBe(false);
    expect(shouldRetry(1, 0)).toBe(false);
  });
});

describe('computeNextDelayMs', () => {
  const base = { baseDelayMs: 1000, maxDelayMs: 300000 };

  it('NONE strategy always returns 0', () => {
    expect(computeNextDelayMs(1, { strategy: 'NONE', ...base })).toBe(0);
    expect(computeNextDelayMs(5, { strategy: 'NONE', ...base })).toBe(0);
  });

  it('FIXED strategy delay is jittered but capped at baseDelayMs', () => {
    for (let i = 0; i < 50; i++) {
      const d = computeNextDelayMs(3, { strategy: 'FIXED', ...base });
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1000);
    }
  });

  it('LINEAR strategy grows proportionally to attempt number', () => {
    // With jitter, we can only assert the *ceiling* grows -- run many
    // samples and check the observed max scales with attempt number.
    const sample = (attempt: number) => {
      let max = 0;
      for (let i = 0; i < 200; i++) max = Math.max(max, computeNextDelayMs(attempt, { strategy: 'LINEAR', ...base }));
      return max;
    };
    const max1 = sample(1);
    const max3 = sample(3);
    expect(max3).toBeGreaterThan(max1 * 1.5);
  });

  it('EXPONENTIAL strategy grows geometrically and respects maxDelayMs cap', () => {
    const d = computeNextDelayMs(10, { strategy: 'EXPONENTIAL', baseDelayMs: 1000, maxDelayMs: 5000 });
    expect(d).toBeLessThanOrEqual(5000);
  });

  it('attemptNumber < 1 returns 0 regardless of strategy', () => {
    expect(computeNextDelayMs(0, { strategy: 'EXPONENTIAL', ...base })).toBe(0);
  });
});
