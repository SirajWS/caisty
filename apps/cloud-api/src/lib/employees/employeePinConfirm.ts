/**
 * FIX.03A QA-064 — the signed-in employee re-enters their own PIN to confirm
 * one sensitive action (a refund). Valid for that one request only: nothing is
 * issued or stored. Uses the same credential check and the same throttling /
 * lockout as the PIN sign-in (EMP.1b), so a refund prompt cannot be used to
 * probe PINs faster than the login screen.
 */
import { verifyEmployeePin } from "./employeeCredentials.js";
import { validateEmployeePinInput } from "./employeePinPolicy.js";
import {
  checkEmployeeAuthRateLimit,
  clearEmployeeAuthFailures,
  recordEmployeeAuthFailure,
} from "./employeeAuthRateLimit.js";
import type {
  EmployeeLoginCredentialRow,
  EmployeeLoginRateLimitHooks,
} from "./employeeLogin.js";

export type EmployeePinConfirmDeps = {
  findCredential: (employeeId: string) => Promise<EmployeeLoginCredentialRow | null>;
  rateLimit?: EmployeeLoginRateLimitHooks;
  verifyPin?: (pin: string, hash: string) => Promise<boolean>;
};

export type EmployeePinConfirmResult =
  | { ok: true }
  | {
      ok: false;
      code: "PIN_REQUIRED" | "PIN_INVALID" | "RATE_LIMITED";
      message: string;
      statusCode: 400 | 401 | 429;
      retryAfterMs?: number;
    };

const defaultRateLimit: EmployeeLoginRateLimitHooks = {
  check: checkEmployeeAuthRateLimit,
  recordFailure: recordEmployeeAuthFailure,
  clearFailures: clearEmployeeAuthFailures,
};

const PIN_INVALID = {
  ok: false as const,
  code: "PIN_INVALID" as const,
  message: "The PIN is not correct.",
  statusCode: 401 as const,
};

export async function confirmEmployeePin(
  input: { orgId: string; deviceId: string; employeeId: string; pin: unknown },
  deps: EmployeePinConfirmDeps,
): Promise<EmployeePinConfirmResult> {
  if (input.pin == null || String(input.pin).trim() === "") {
    return {
      ok: false,
      code: "PIN_REQUIRED",
      message: "Enter your PIN to confirm this refund.",
      statusCode: 400,
    };
  }
  const key = { orgId: input.orgId, employeeId: input.employeeId, deviceId: input.deviceId };
  const rateLimit = deps.rateLimit ?? defaultRateLimit;
  const rate = await rateLimit.check(key);
  if (!rate.allowed) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "Too many authentication attempts. Try again later.",
      statusCode: 429,
      retryAfterMs: rate.retryAfterMs,
    };
  }

  const pinCheck = validateEmployeePinInput(input.pin);
  const credential = pinCheck.ok ? await deps.findCredential(input.employeeId) : null;
  const usable =
    pinCheck.ok &&
    credential &&
    credential.orgId === input.orgId &&
    credential.employeeId === input.employeeId &&
    credential.pinHash &&
    !credential.revokedAt;
  const verify = deps.verifyPin ?? verifyEmployeePin;
  const pinOk = usable ? await verify(pinCheck.pin, credential!.pinHash!) : false;
  if (!pinOk) {
    const after = await rateLimit.recordFailure(key);
    if (!after.allowed) {
      return {
        ok: false,
        code: "RATE_LIMITED",
        message: "Too many authentication attempts. Try again later.",
        statusCode: 429,
        retryAfterMs: after.retryAfterMs,
      };
    }
    return PIN_INVALID;
  }
  await rateLimit.clearFailures(key);
  return { ok: true };
}
