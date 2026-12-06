import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bindDeviceRequest } from "../deviceBindService.js";
import { rotateLicenseKey, LICENSE_KEY_ROTATED_EVENT } from "../licenseKeyRotation.js";
import { authenticatePosDevice } from "../posDeviceAuth.js";
import { verifyLicenseForPos } from "../../services/licensingService.js";

/**
 * SECURITY.SECRETS.1c — in-place license key rotation against live PostgreSQL.
 * Synthetic organization only (removed afterwards). Proves that the license id,
 * device identity, station code, employee assignment and seat count survive,
 * that the old key is rejected, and that the POS re-activation path
 * (/devices/bind with the same fingerprint and the new key) reuses the existing
 * device instead of creating one. Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG = "5ec1c001-bbbb-4bb1-8b01-0000005ec1c1";
const CUST = "5ec1c002-bbbb-4bb1-8b01-0000005ec1c1";
const LIC = "5ec1c003-bbbb-4bb1-8b01-0000005ec1c1";
const DEV = "5ec1c004-bbbb-4bb1-8b01-0000005ec1c1";
const EMP = "5ec1c005-bbbb-4bb1-8b01-0000005ec1c1";
const OLD_KEY = "SYNT-SECR-ETS1-COLD";
const FINGERPRINT = "dev_secrets1c_synthetic_fp";
const STATION = "K91";

describe.skipIf(!LIVE)("SECURITY.SECRETS.1c live license key rotation", () => {
  let sql: ReturnType<typeof postgres>;

  async function cleanup() {
    await sql`DELETE FROM license_events WHERE org_id = ${ORG}`;
    await sql`DELETE FROM employee_device_assignments WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM employees WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM devices WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    await sql`DELETE FROM organization_owners WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await sql`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL || "", { max: 2 });
    await cleanup();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'secrets1c', 'secrets1c-synthetic')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'secrets1c', 'secrets1c@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${ORG}::uuid, ${CUST}::uuid, 'sole_customer_claim')`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${ORG}::uuid, 'secrets1c', 'TND', 'TN')`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, ${OLD_KEY}, 'pro', 2, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, fingerprint, station_code)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'Synthetic register', 'pos', 'active', ${LIC}, ${FINGERPRINT}, ${STATION})`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${EMP}::uuid, ${ORG}::uuid, 'Synthetic cashier', 'CASHIER', 'active')`;
    await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${ORG}::uuid, ${EMP}::uuid, ${DEV}::uuid)`;
  });

  afterAll(async () => {
    await cleanup();
    await sql.end();
  });

  it("rotates in place, audits without keys, invalidates the old key and keeps the device", async () => {
    const snapshot = async () => ({
      license: (await sql`SELECT id, org_id, customer_id, plan, max_devices, status FROM licenses WHERE id = ${LIC}`)[0],
      devices: await sql`SELECT id, license_id, station_code, status, fingerprint, name FROM devices WHERE org_id = ${ORG}::uuid ORDER BY id`,
      assignments: await sql`SELECT employee_id, device_id FROM employee_device_assignments WHERE org_id = ${ORG}::uuid`,
    });
    const before = await snapshot();

    const result = await rotateLicenseKey({ licenseId: LIC, reason: "test", actor: "vitest", reference: "SECURITY.SECRETS.1c" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const newKey = result.newKey;
    expect(newKey).toMatch(/^CSTY(-[A-HJ-NP-Z2-9]{4}){4}$/);
    expect(newKey).not.toBe(OLD_KEY);
    expect(result.previousKey).toBe(OLD_KEY);
    expect(result.devicesBound).toBe(1);
    expect(result.sessionsRevoked).toBe(0);

    // License row: same id, new key; nothing else changed.
    const [row] = await sql`SELECT key FROM licenses WHERE id = ${LIC}`;
    expect(row.key).toBe(newKey);
    expect(await snapshot()).toEqual(before);

    // Audit: one key_rotated event without key values or hashes.
    const events = await sql`SELECT type, metadata FROM license_events WHERE license_id = ${LIC}`;
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe(LICENSE_KEY_ROTATED_EVENT);
    const meta = JSON.stringify(events[0].metadata);
    expect(meta).not.toContain(newKey);
    expect(meta).not.toContain(OLD_KEY);
    expect(meta).not.toMatch(/[0-9a-f]{32,}/);
    expect(events[0].metadata).toMatchObject({ rotationId: result.rotationId, reason: "test", actor: "vitest", devicesBound: 1 });

    // Old key rejected everywhere; new key accepted for the same device.
    expect(await authenticatePosDevice({ deviceId: DEV, licenseKey: OLD_KEY })).toMatchObject({ ok: false, error: "invalid_license" });
    expect(await authenticatePosDevice({ deviceId: DEV, licenseKey: newKey })).toMatchObject({ ok: true, context: { deviceId: DEV, licenseId: LIC } });
    expect(await verifyLicenseForPos({ licenseKey: OLD_KEY, deviceId: DEV } as never)).toMatchObject({ ok: false, errorCode: "NOT_FOUND" });
    const verifyNew = await verifyLicenseForPos({ licenseKey: newKey, deviceId: DEV } as never);
    expect(verifyNew.ok).toBe(true);
    expect(verifyNew.device?.id).toBe(DEV);
    expect(verifyNew.devices).toMatchObject({ used: 1, limit: 2 });

    // POS re-activation: /devices/bind with the new key and the same fingerprint reuses the device.
    const rebind = await bindDeviceRequest({ licenseKey: newKey, deviceName: "Synthetic register", deviceType: "pos", fingerprint: FINGERPRINT });
    expect(rebind).toMatchObject({ kind: "active", created: false });
    if (rebind.kind === "active") expect(String(rebind.device.id)).toBe(DEV);
    const oldBind = await bindDeviceRequest({ licenseKey: OLD_KEY, deviceName: "x", fingerprint: FINGERPRINT });
    expect(oldBind).toMatchObject({ kind: "error", reason: "invalid_or_expired" });

    const after = await snapshot();
    expect(after.devices).toHaveLength(1);
    expect(after.devices[0]).toMatchObject({ id: DEV, license_id: LIC, station_code: STATION, status: "active" });
    expect(after.assignments).toEqual(before.assignments);
  });

  it("refuses unknown licenses and missing input", async () => {
    expect(await rotateLicenseKey({ licenseId: "5ec1cfff-0000-4000-8000-000000000000", reason: "t", actor: "a" }))
      .toEqual({ ok: false, code: "license_not_found" });
    expect(await rotateLicenseKey({ licenseId: "", reason: "t", actor: "a" })).toEqual({ ok: false, code: "invalid_input" });
  });
});
