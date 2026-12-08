// ADMIN.AUTH.SECURITY.1 — in-memory sliding-window limiter for admin
// password-reset requests. Applied before the account lookup, so a limited
// response says nothing about whether an e-mail exists.
export type SlidingWindowLimiter = {
  /** Records one attempt; returns false when the key is over its limit. */
  hit(key: string, now?: number): boolean;
  /** True when the key has reached its limit (does not record an attempt). */
  isBlocked(key: string, now?: number): boolean;
  clear(key: string): void;
  reset(): void;
};

export function createSlidingWindowLimiter(
  limit: number,
  windowMs: number,
  maxKeys = 10_000,
): SlidingWindowLimiter {
  const hits = new Map<string, number[]>();
  return {
    hit(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.delete(key);
      hits.set(key, recent);
      if (hits.size > maxKeys) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
      return true;
    },
    isBlocked(key, now = Date.now()) {
      return (hits.get(key) ?? []).filter((t) => now - t < windowMs).length >= limit;
    },
    clear(key) {
      hits.delete(key);
    },
    reset() {
      hits.clear();
    },
  };
}

/** Per client IP: 10 reset requests per 15 minutes. */
export const adminResetIpLimiter = createSlidingWindowLimiter(10, 15 * 60_000);
/** Per e-mail (existing or not): 3 reset requests per hour. */
export const adminResetEmailLimiter = createSlidingWindowLimiter(3, 60 * 60_000);

/** Failed current-password checks per admin account: 5 per 15 minutes. */
export const adminChangePasswordFailureLimiter = createSlidingWindowLimiter(5, 15 * 60_000);

export const ADMIN_PASSWORD_MIN_LENGTH = 12;
export const ADMIN_PASSWORD_MAX_LENGTH = 128;
