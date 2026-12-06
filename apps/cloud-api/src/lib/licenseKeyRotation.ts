// SECURITY.SECRETS.1c — in-place license key rotation.
//
// One transaction per license:
//   1. lock the license row (SELECT … FOR UPDATE);
//   2. generate a new key with the CSPRNG generator (licenseKey.ts) — retried on
//      the improbable collision with the UNIQUE constraint `licenses_key_unique`;
//   3. UPDATE licenses SET key = <new> WHERE id = <id>  — the license id, plan,
//      seats, validity and every device association (devices.license_id,
//      station codes, employee device assignments, financial history) stay as
//      they are, because nothing references the key itself;
//   4. LICENSE.RECOVERY.1a — revoke every still-valid employee session on the
//      devices bound to this license (revocation_reason `license_key_rotated`)
//      and append one SESSION_REVOKED row per session to the append-only
//      employee_auth_events table, with the same dedupe key the session
//      middleware uses, so a later presentation of the token is not
//      double-counted. Existing audit rows are never touched;
//   5. append a `key_rotated` row to license_events. The audit row never holds
//      the old or the new key (nor a hash of either).
//
// All of it commits or rolls back together: there is no window in which the
// new key exists while sessions issued under the old key still work.
//
// The new key is returned to the caller only; callers must write it to an
// access-restricted location outside the repository and never log it.

import { randomUUID } from "node:crypto";

import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { employeeAuthEvents, employeeSessions } from "../db/schema/employees.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import { licenses } from "../db/schema/licenses.js";
import {
  buildEmployeeAuthEventRow,
  sessionDedupeKey,
  type EmployeeAuthEventRow,
} from "./employees/employeeAuthEvents.js";
import {
  generateLicenseKey,
  LICENSE_KEY_DEFAULT_GROUP_LENGTH,
  LICENSE_KEY_DEFAULT_GROUPS,
  licenseKeyEntropyBits,
} from "./licenseKey.js";

export const LICENSE_KEY_ROTATED_EVENT = "key_rotated";
/** employee_sessions.revocation_reason for sessions ended by a key rotation. */
export const LICENSE_KEY_ROTATED_SESSION_REASON = "license_key_rotated";
const MAX_GENERATION_ATTEMPTS = 5;

export type RotateLicenseKeyInput = {
  licenseId: string;
  reason: string;
  actor: string;
  /** Package / change reference recorded in the audit metadata. */
  reference?: string;
};

export type RotateLicenseKeyResult =
  | {
      ok: true;
      licenseId: string;
      orgId: string | null;
      rotationId: string;
      newKey: string;
      /** Kept only in memory for post-rotation checks; never persisted or logged. */
      previousKey: string;
      devicesBound: number;
      /** Employee sessions revoked in the rotation transaction. */
      sessionsRevoked: number;
    }
  | { ok: false; code: "license_not_found" | "invalid_input" | "key_generation_failed" };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function generateUnusedKey(tx: Tx, currentKey: string): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
    const candidate = generateLicenseKey("CSTY");
    if (candidate === currentKey) continue;
    const [taken] = await tx
      .select({ id: licenses.id })
      .from(licenses)
      .where(eq(licenses.key, candidate))
      .limit(1);
    if (!taken) return candidate;
  }
  return null;
}

export async function rotateLicenseKey(
  input: RotateLicenseKeyInput,
): Promise<RotateLicenseKeyResult> {
  const licenseId = input.licenseId?.trim();
  const reason = input.reason?.trim();
  const actor = input.actor?.trim();
  if (!licenseId || !reason || !actor) return { ok: false, code: "invalid_input" };

  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        const locked = (await tx.execute(
          sql`SELECT id, org_id, key FROM licenses WHERE id = ${licenseId} FOR UPDATE`,
        )) as unknown as { id: string; org_id: string | null; key: string }[];
        const row = locked[0];
        if (!row) return { ok: false as const, code: "license_not_found" as const };

        const newKey = await generateUnusedKey(tx, row.key);
        if (!newKey) return { ok: false as const, code: "key_generation_failed" as const };

        const now = new Date();
        await tx
          .update(licenses)
          .set({ key: newKey, updatedAt: now } as Partial<typeof licenses.$inferInsert>)
          .where(eq(licenses.id, licenseId));

        const bound = (await tx.execute(
          sql`SELECT count(*)::int AS n FROM devices WHERE license_id = ${licenseId}`,
        )) as unknown as { n: number }[];

        const revoked = await tx
          .update(employeeSessions)
          .set({ revokedAt: now, revocationReason: LICENSE_KEY_ROTATED_SESSION_REASON })
          .where(
            and(
              isNull(employeeSessions.revokedAt),
              gt(employeeSessions.expiresAt, now),
              inArray(
                employeeSessions.deviceId,
                tx.select({ id: devices.id }).from(devices).where(eq(devices.licenseId, licenseId)),
              ),
            ),
          )
          .returning({
            id: employeeSessions.id,
            orgId: employeeSessions.orgId,
            employeeId: employeeSessions.employeeId,
            deviceId: employeeSessions.deviceId,
          });

        const auditRows = revoked
          .map((s) =>
            buildEmployeeAuthEventRow({
              orgId: String(s.orgId),
              eventType: "SESSION_REVOKED",
              employeeId: s.employeeId,
              deviceId: s.deviceId,
              sessionId: s.id,
              reasonCode: "session_revoked",
              revocationReason: LICENSE_KEY_ROTATED_SESSION_REASON,
              dedupeKey: sessionDedupeKey("SESSION_REVOKED", s.id),
              metadata: { flow: "license_key_rotation" },
            }),
          )
          .filter((row): row is EmployeeAuthEventRow => row !== null);
        if (auditRows.length > 0) {
          await tx.insert(employeeAuthEvents).values(auditRows).onConflictDoNothing();
        }

        const rotationId = randomUUID();
        await tx.insert(licenseEvents).values({
          orgId: String(row.org_id ?? ""),
          licenseId,
          type: LICENSE_KEY_ROTATED_EVENT,
          metadata: {
            rotationId,
            reason,
            actor,
            reference: input.reference ?? null,
            keyFormat: {
              prefix: "CSTY",
              groups: LICENSE_KEY_DEFAULT_GROUPS,
              groupLength: LICENSE_KEY_DEFAULT_GROUP_LENGTH,
              entropyBits: licenseKeyEntropyBits(
                LICENSE_KEY_DEFAULT_GROUPS,
                LICENSE_KEY_DEFAULT_GROUP_LENGTH,
              ),
            },
            devicesBound: bound[0]?.n ?? 0,
            sessionsRevoked: revoked.length,
            // Intentionally no key values or key hashes.
          },
          createdAt: now,
        });

        return {
          ok: true as const,
          licenseId,
          orgId: row.org_id,
          rotationId,
          newKey,
          previousKey: row.key,
          devicesBound: bound[0]?.n ?? 0,
          sessionsRevoked: revoked.length,
        };
      });
    } catch (err) {
      // A concurrent insert of the same key between check and update: retry with a new key.
      if (isUniqueViolation(err) && attempt < MAX_GENERATION_ATTEMPTS - 1) continue;
      throw err;
    }
  }
  return { ok: false, code: "key_generation_failed" };
}
