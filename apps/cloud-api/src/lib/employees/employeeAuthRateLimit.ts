/**
 * EMP.1b.2 — In-memory authentication rate limiting for Core 1.0.
 *
 * Limitations (documented):
 * - Process-local: multi-instance / restart resets counters unless DB attempts are also used.
 * - Sufficient for single-node local/staging Core 1.0 when paired with employee_auth_attempts.
 * - Keys use orgId + employeeId + deviceId from authenticated device context (not spoofable alone).
 */

export const EMPLOYEE_AUTH_WINDOW_MS = 15 * 60 * 1000;
export const EMPLOYEE_AUTH_MAX_FAILURES = 5;
export const EMPLOYEE_AUTH_LOCKOUT_MS = 15 * 60 * 1000;
export const EMPLOYEE_AUTH_DEVICE_MAX_FAILURES = 20;

type Bucket = {
  failures: number;
  windowStartedAt: number;
  lockedUntil: number | null;
};

const employeeDeviceBuckets = new Map<string, Bucket>();
const deviceBuckets = new Map<string, Bucket>();

function keyEmployeeDevice(orgId: string, employeeId: string, deviceId: string) {
  return `${orgId}|${employeeId}|${deviceId}`;
}

function keyDevice(orgId: string, deviceId: string) {
  return `${orgId}|${deviceId}`;
}

function pruneBucket(bucket: Bucket, now: number): Bucket {
  if (now - bucket.windowStartedAt > EMPLOYEE_AUTH_WINDOW_MS) {
    return { failures: 0, windowStartedAt: now, lockedUntil: null };
  }
  if (bucket.lockedUntil && bucket.lockedUntil <= now) {
    return { failures: 0, windowStartedAt: now, lockedUntil: null };
  }
  return bucket;
}

export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number; scope: "employee" | "device" };

export function checkEmployeeAuthRateLimit(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
  now?: number;
}): RateLimitDecision {
  const now = input.now ?? Date.now();
  const ek = keyEmployeeDevice(input.orgId, input.employeeId, input.deviceId);
  const dk = keyDevice(input.orgId, input.deviceId);

  let emp = pruneBucket(
    employeeDeviceBuckets.get(ek) || {
      failures: 0,
      windowStartedAt: now,
      lockedUntil: null,
    },
    now,
  );
  employeeDeviceBuckets.set(ek, emp);

  let dev = pruneBucket(
    deviceBuckets.get(dk) || {
      failures: 0,
      windowStartedAt: now,
      lockedUntil: null,
    },
    now,
  );
  deviceBuckets.set(dk, dev);

  if (emp.lockedUntil && emp.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterMs: emp.lockedUntil - now,
      scope: "employee",
    };
  }
  if (dev.lockedUntil && dev.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterMs: dev.lockedUntil - now,
      scope: "device",
    };
  }
  return { allowed: true };
}

export function recordEmployeeAuthFailure(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
  now?: number;
}): RateLimitDecision {
  const now = input.now ?? Date.now();
  const ek = keyEmployeeDevice(input.orgId, input.employeeId, input.deviceId);
  const dk = keyDevice(input.orgId, input.deviceId);

  // Mutate the stored bucket object so interleaved sync callers share one counter.
  const empExisting = employeeDeviceBuckets.get(ek) || {
    failures: 0,
    windowStartedAt: now,
    lockedUntil: null,
  };
  const emp = pruneBucket(empExisting, now);
  if (emp !== empExisting) {
    employeeDeviceBuckets.set(ek, emp);
  } else if (!employeeDeviceBuckets.has(ek)) {
    employeeDeviceBuckets.set(ek, emp);
  }
  emp.failures += 1;
  if (emp.failures >= EMPLOYEE_AUTH_MAX_FAILURES) {
    emp.lockedUntil = now + EMPLOYEE_AUTH_LOCKOUT_MS;
  }

  const devExisting = deviceBuckets.get(dk) || {
    failures: 0,
    windowStartedAt: now,
    lockedUntil: null,
  };
  const dev = pruneBucket(devExisting, now);
  if (dev !== devExisting) {
    deviceBuckets.set(dk, dev);
  } else if (!deviceBuckets.has(dk)) {
    deviceBuckets.set(dk, dev);
  }
  dev.failures += 1;
  if (dev.failures >= EMPLOYEE_AUTH_DEVICE_MAX_FAILURES) {
    dev.lockedUntil = now + EMPLOYEE_AUTH_LOCKOUT_MS;
  }

  return checkEmployeeAuthRateLimit({ ...input, now });
}

export function clearEmployeeAuthFailures(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
}): void {
  employeeDeviceBuckets.delete(
    keyEmployeeDevice(input.orgId, input.employeeId, input.deviceId),
  );
}

/** Test helper — clears all in-memory buckets. */
export function _resetEmployeeAuthRateLimitForTests(): void {
  employeeDeviceBuckets.clear();
  deviceBuckets.clear();
}
