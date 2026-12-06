/**
 * EMP.SALES.1 — Cloud-issued proof of the employee display name of a session.
 *
 * Cloud returns `nameProof` with every employee session it issues or confirms
 * (login, unlock, GET /pos/employees/session):
 *
 *   key       = HMAC-SHA256(JWT_SECRET, "caisty.session-name-key.v1")   (server only)
 *   nameProof = HMAC-SHA256(key, "caisty.session-name.v1|<sessionId>|<employeeId>|<displayName>")
 *
 * The POS cannot compute it (it never sees the key), so a device can only
 * attribute a sale under a name Cloud itself gave that session. Rotating
 * JWT_SECRET invalidates outstanding proofs; Cloud then records its own current
 * name instead (see saleAttribution.ts). The proof is not a credential: it
 * authenticates nothing and only vouches for a (session, employee, name) triple.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "../../config/env.js";

export const SESSION_NAME_PROOF_VERSION = "caisty.session-name.v1";
const KEY_LABEL = "caisty.session-name-key.v1";
const HEX64_RE = /^[0-9a-f]{64}$/i;
const DISPLAY_NAME_MAX = 255;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

/** Same normalization on Cloud and POS: the signed name is exactly the stored one. */
export function normalizeAttributionName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim().slice(0, DISPLAY_NAME_MAX);
}

/** Proof for the name as POS will sign it (normalized); null when there is no name. */
export function sessionNameProofFor(input: {
  sessionId: string;
  employeeId: string;
  displayName: unknown;
}): string | null {
  const displayName = normalizeAttributionName(input.displayName);
  if (!input.sessionId || !input.employeeId || !displayName) return null;
  return createSessionNameProof({ sessionId: input.sessionId, employeeId: input.employeeId, displayName });
}

function nameKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_LABEL, "utf8").digest();
}

export function sessionNameProofMessage(input: {
  sessionId: string;
  employeeId: string;
  displayName: string;
}): string {
  return [SESSION_NAME_PROOF_VERSION, input.sessionId, input.employeeId, input.displayName].join("|");
}

export function createSessionNameProof(
  input: { sessionId: string; employeeId: string; displayName: string },
  secret: string = env.JWT_SECRET,
): string {
  return createHmac("sha256", nameKey(secret))
    .update(sessionNameProofMessage(input), "utf8")
    .digest("hex");
}

export function verifySessionNameProof(
  input: { sessionId: string; employeeId: string; displayName: string; proof: unknown },
  secret: string = env.JWT_SECRET,
): boolean {
  if (typeof input.proof !== "string" || !HEX64_RE.test(input.proof)) return false;
  const expected = Buffer.from(createSessionNameProof(input, secret), "hex");
  const given = Buffer.from(input.proof.toLowerCase(), "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
