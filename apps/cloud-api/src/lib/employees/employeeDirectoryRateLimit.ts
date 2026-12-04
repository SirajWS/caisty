/**
 * EMP.1b.3 — Lightweight in-memory rate limit for POS employee directory.
 * Keys use authenticated orgId+deviceId (not spoofable alone).
 */

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 60;

type Bucket = { count: number; windowStartedAt: number };
const buckets = new Map<string, Bucket>();

export function checkEmployeeDirectoryRateLimit(input: {
  orgId: string;
  deviceId: string;
  now?: number;
}): { allowed: true } | { allowed: false; retryAfterMs: number } {
  const now = input.now ?? Date.now();
  const key = `${input.orgId}|${input.deviceId}`;
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.windowStartedAt > WINDOW_MS) {
    bucket = { count: 0, windowStartedAt: now };
    buckets.set(key, bucket);
  }
  if (bucket.count >= MAX_REQUESTS) {
    return {
      allowed: false,
      retryAfterMs: bucket.windowStartedAt + WINDOW_MS - now,
    };
  }
  bucket.count += 1;
  return { allowed: true };
}

export function _resetEmployeeDirectoryRateLimitForTests(): void {
  buckets.clear();
}
