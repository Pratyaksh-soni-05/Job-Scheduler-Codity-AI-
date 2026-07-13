export type RetryStrategy = 'NONE' | 'FIXED' | 'LINEAR' | 'EXPONENTIAL';

export interface RetryConfig {
  strategy: RetryStrategy;
  baseDelayMs: number;
  maxDelayMs: number;
}

// Full jitter (AWS-style): delay = random(0, min(maxDelay, base * growth)).
// Jitter is applied even to FIXED/LINEAR to avoid thundering-herd retries
// when many jobs fail around the same time (e.g. a downstream outage).
export function computeNextDelayMs(attemptNumber: number, cfg: RetryConfig): number {
  if (cfg.strategy === 'NONE' || attemptNumber < 1) return 0;

  let raw: number;
  switch (cfg.strategy) {
    case 'FIXED':
      raw = cfg.baseDelayMs;
      break;
    case 'LINEAR':
      raw = cfg.baseDelayMs * attemptNumber;
      break;
    case 'EXPONENTIAL':
      raw = cfg.baseDelayMs * Math.pow(2, attemptNumber - 1);
      break;
    default:
      raw = cfg.baseDelayMs;
  }
  const capped = Math.min(raw, cfg.maxDelayMs);
  return Math.floor(Math.random() * capped);
}

export function shouldRetry(attemptNumber: number, maxRetries: number): boolean {
  return attemptNumber <= maxRetries;
}
