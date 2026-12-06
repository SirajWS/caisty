// LICENSE.RECOVERY.1a — server-side limit on licence-key guessing.
//
// Applies to the unauthenticated endpoints that accept a licence key and say
// whether it exists: POST /licenses/verify (recovery, activation, re-check) and
// POST /devices/bind. Being server-side, it cannot be reset by clearing browser
// storage or restarting the POS.
//
// Design:
// - Buckets are per client source address only, never per device or licence,
//   so an unauthenticated caller can only ever throttle its own address; it
//   cannot lock a legitimate station elsewhere.
// - Only DISTINCT unknown keys count. A station that keeps re-sending its one
//   stale (rotated) key in the background never adds up, so a shop with several
//   locked stations behind one address is not throttled while it recovers;
//   someone guessing keys is.
// - A block lasts until the end of the fixed window in which the limit was
//   reached (at most WINDOW_MS) and is never extended by further attempts.
// - Attempted keys are never logged or persisted. To tell keys apart, only an
//   HMAC with a random per-process secret is held in memory for the window.
// - Memory is bounded: at most MAX_TRACKED_SOURCES addresses and
//   MAX_DISTINCT_FAILURES fingerprints per address.
//
// Note: the source is `request.ip`. Behind a reverse proxy, Fastify's
// `trustProxy` must be configured, or every client shares the proxy address.

import { createHmac, randomBytes } from "node:crypto";

export const LICENSE_KEY_ATTEMPT_WINDOW_MS = 15 * 60_000;
export const LICENSE_KEY_MAX_DISTINCT_FAILURES = 10;
const MAX_TRACKED_SOURCES = 10_000;

type Bucket = {
  windowStartedAt: number;
  failedKeys: Set<string>;
  blocked: boolean;
};

const buckets = new Map<string, Bucket>();
let secret = randomBytes(32);

function fingerprint(key: string): string {
  return createHmac("sha256", secret)
    .update(key.trim().toUpperCase(), "utf8")
    .digest("base64url")
    .slice(0, 22);
}

function sourceKey(source: string | undefined | null): string {
  const s = String(source ?? "").trim();
  return s || "unknown";
}

function liveBucket(source: string, now: number): Bucket | undefined {
  const bucket = buckets.get(source);
  if (bucket && now - bucket.windowStartedAt >= LICENSE_KEY_ATTEMPT_WINDOW_MS) {
    buckets.delete(source);
    return undefined;
  }
  return bucket;
}

function evictIfNeeded(now: number): void {
  if (buckets.size < MAX_TRACKED_SOURCES) return;
  for (const [source, bucket] of buckets) {
    if (now - bucket.windowStartedAt >= LICENSE_KEY_ATTEMPT_WINDOW_MS) buckets.delete(source);
  }
  // Still full: drop the oldest entries (Map keeps insertion order).
  for (const source of buckets.keys()) {
    if (buckets.size < MAX_TRACKED_SOURCES) break;
    buckets.delete(source);
  }
}

export type LicenseKeyAttemptGate =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Called before the key is evaluated. A blocked source learns nothing about any key. */
export function checkLicenseKeyAttempt(input: {
  source: string | undefined | null;
  now?: number;
}): LicenseKeyAttemptGate {
  const now = input.now ?? Date.now();
  const bucket = liveBucket(sourceKey(input.source), now);
  if (!bucket?.blocked) return { allowed: true };
  const remainingMs = bucket.windowStartedAt + LICENSE_KEY_ATTEMPT_WINDOW_MS - now;
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
}

/** Records an unknown/invalid key. Returns whether the source is now blocked. */
export function recordFailedLicenseKeyAttempt(input: {
  source: string | undefined | null;
  key: unknown;
  now?: number;
}): { blocked: boolean; distinctFailures: number } {
  const now = input.now ?? Date.now();
  const source = sourceKey(input.source);
  const key = typeof input.key === "string" ? input.key.trim() : "";
  let bucket = liveBucket(source, now);
  if (!key) return { blocked: Boolean(bucket?.blocked), distinctFailures: bucket?.failedKeys.size ?? 0 };
  if (!bucket) {
    evictIfNeeded(now);
    bucket = { windowStartedAt: now, failedKeys: new Set(), blocked: false };
    buckets.set(source, bucket);
  }
  if (!bucket.blocked) {
    bucket.failedKeys.add(fingerprint(key));
    if (bucket.failedKeys.size >= LICENSE_KEY_MAX_DISTINCT_FAILURES) {
      bucket.blocked = true;
      bucket.failedKeys.clear(); // nothing more to compare until the window ends
    }
  }
  return { blocked: bucket.blocked, distinctFailures: bucket.blocked ? LICENSE_KEY_MAX_DISTINCT_FAILURES : bucket.failedKeys.size };
}

/** Diagnostics/tests: number of tracked sources. */
export function licenseKeyAttemptSourceCount(): number {
  return buckets.size;
}

export function _resetLicenseKeyAttemptLimitForTests(): void {
  buckets.clear();
  secret = randomBytes(32);
}
