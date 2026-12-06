import { Writable } from "node:stream";

import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EMPLOYEE_PIN_ALGORITHM, hashEmployeePin } from "../../lib/employees/employeeCredentials.js";
import {
  _resetLicenseKeyAttemptLimitForTests,
  LICENSE_KEY_MAX_DISTINCT_FAILURES,
} from "../../lib/licenseKeyAttemptLimit.js";
import { LICENSE_KEY_ROTATED_SESSION_REASON, rotateLicenseKey } from "../../lib/licenseKeyRotation.js";
import { buildSecureLoggerOptions } from "../../lib/logSanitizer.js";
import { registerCloudApiAuthHook } from "../../lib/registerCloudApiAuthHook.js";
import { registerPosCatalogRoutes } from "../pos-catalog.js";
import { registerPosEmployeeRoutes } from "../pos-employees.js";
import { registerPosSyncRoutes } from "../pos-sync.js";
import { registerPublicLicenseRoutes } from "../public-license.js";

/**
 * LICENSE.RECOVERY.1 — the POS recovery path against the production HTTP stack
 * (global auth hook, /licenses/verify, employee login/session, catalog, sync)
 * and live PostgreSQL. Synthetic organizations only, removed afterwards.
 *
 * Existing activated station + employee → key rotated in place → old key and
 * the employee session are rejected → recovery verify (new key + existing
 * device id) confirms the SAME device without /devices/bind → PIN login,
 * session, catalog and sync work with the new key → foreign / wrong keys
 * cannot claim the device → no duplicate device, seat, station or assignment
 * change, and no key in the API log. Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG = "5ec3c001-bbbb-4bb1-8b01-0000005ec3c1";
const CUST = "5ec3c002-bbbb-4bb1-8b01-0000005ec3c1";
const LIC = "5ec3c003-bbbb-4bb1-8b01-0000005ec3c1";
const DEV = "5ec3c004-bbbb-4bb1-8b01-0000005ec3c1";
const EMP = "5ec3c005-bbbb-4bb1-8b01-0000005ec3c1";
const OTHER_ORG = "5ec3c011-bbbb-4bb1-8b01-0000005ec3c1";
const OTHER_CUST = "5ec3c012-bbbb-4bb1-8b01-0000005ec3c1";
const OTHER_LIC = "5ec3c013-bbbb-4bb1-8b01-0000005ec3c1";
const OTHER_DEV = "5ec3c014-bbbb-4bb1-8b01-0000005ec3c1";
const RELEASED_DEV = "5ec3c006-bbbb-4bb1-8b01-0000005ec3c1";
const PENDING_DEV = "5ec3c007-bbbb-4bb1-8b01-0000005ec3c1";
const EXPIRED_SESSION = "5ec3c008-bbbb-4bb1-8b01-0000005ec3c1";
const OLD_KEY = "SYNT-RECO-VERY-OLDK";
const OTHER_KEY = "SYNT-RECO-VERY-OTHR-KEY1";
const WRONG_KEY = "SYNT-RECO-VERY-WRNG-KEY2";
const FP = "dev_recovery1_synthetic_fp";
const PIN = "4826";

describe.skipIf(!LIVE)("LICENSE.RECOVERY.1 live recovery path", () => {
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  let newKey = "";
  let oldToken = "";
  const logLines: string[] = [];

  async function cleanup() {
    for (const orgId of [ORG, OTHER_ORG]) {
      await sql`DELETE FROM license_events WHERE org_id = ${orgId}`;
      await sql`DELETE FROM employee_sessions WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_auth_attempts WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_device_assignments WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_credentials WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employees WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM devices WHERE org_id = ${orgId}::uuid`;
    }
    await sql`DELETE FROM licenses WHERE id IN (${LIC}, ${OTHER_LIC})`;
    for (const [orgId, custId] of [[ORG, CUST], [OTHER_ORG, OTHER_CUST]]) {
      await sql`DELETE FROM org_station_counters WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM organization_owners WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM business_profiles WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM customers WHERE id = ${custId}::uuid`;
      // Removing the organization cascades its append-only employee audit rows.
      await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
    }
  }

  const snapshot = async () => ({
    license: (await sql`SELECT id, org_id, customer_id, plan, max_devices, status FROM licenses WHERE id = ${LIC}`)[0],
    devices: await sql`SELECT id, license_id, station_code, status, fingerprint, name FROM devices WHERE org_id IN (${ORG}::uuid, ${OTHER_ORG}::uuid) ORDER BY id`,
    assignments: await sql`SELECT employee_id, device_id FROM employee_device_assignments WHERE org_id = ${ORG}::uuid`,
  });

  const verify = (key: string, deviceId: string | null = DEV) =>
    app.inject({ method: "POST", url: "/licenses/verify", payload: deviceId ? { key, deviceId } : { key } });
  const login = (key: string) =>
    app.inject({ method: "POST", url: "/pos/employees/login", payload: { deviceId: DEV, licenseKey: key, employeeId: EMP, pin: PIN } });
  const session = (token: string, key: string) =>
    app.inject({ method: "GET", url: "/pos/employees/session", headers: { authorization: `Bearer ${token}`, "x-device-id": DEV, "x-license-key": key } });
  const catalog = (key: string) =>
    app.inject({ method: "GET", url: "/pos/catalog", headers: { "x-device-id": DEV, "x-license-key": key } });
  const heartbeat = (deviceId: string, key?: string) =>
    app.inject({
      method: "POST",
      url: "/devices/heartbeat",
      headers: key ? { "x-license-key": key } : {},
      payload: key ? { deviceId, licenseKey: key } : { deviceId },
    });
  const lastHeartbeat = async (deviceId: string) =>
    (await sql`SELECT last_heartbeat_at FROM devices WHERE id = ${deviceId}::uuid`)[0]?.last_heartbeat_at ?? null;
  const pull = (key: string) =>
    app.inject({ method: "POST", url: "/pos/sync/pull", payload: { schemaVersion: 1, deviceId: DEV, licenseKey: key, limit: 10, cursors: {} } });

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL || "", { max: 4, onnotice: () => {} });
    await cleanup();
    for (const [orgId, custId, slug, lic, key, dev, station] of [
      [ORG, CUST, "license-recovery-1", LIC, OLD_KEY, DEV, "K91"],
      [OTHER_ORG, OTHER_CUST, "license-recovery-1-other", OTHER_LIC, OTHER_KEY, OTHER_DEV, "K01"],
    ]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
      await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${orgId}::uuid, ${custId}::uuid, 'sole_customer_claim')`;
      await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${orgId}::uuid, ${slug}, 'TND', 'TN')`;
      await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
        VALUES (${lic}, ${orgId}::uuid, ${custId}::uuid, ${key}, 'pro', 2, 'active')`;
      await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, fingerprint, station_code)
        VALUES (${dev}::uuid, ${orgId}::uuid, ${custId}::uuid, ${slug}, 'pos', 'active', ${lic}, ${`${FP}_${slug}`}, ${station})`;
    }
    await sql`INSERT INTO employees (id, org_id, display_name, role, status) VALUES (${EMP}::uuid, ${ORG}::uuid, 'Recovery admin', 'ADMIN', 'active')`;
    const hashed = await hashEmployeePin(PIN);
    await sql`INSERT INTO employee_credentials (employee_id, org_id, pin_hash, pin_algorithm)
      VALUES (${EMP}::uuid, ${ORG}::uuid, ${hashed.pinHash}, ${EMPLOYEE_PIN_ALGORITHM})`;
    await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${ORG}::uuid, ${EMP}::uuid, ${DEV}::uuid)`;
    // Released and pending registers of the same organization (heartbeat must not refresh them).
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, fingerprint)
      VALUES (${RELEASED_DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'released register', 'pos', 'released', NULL, ${`${FP}_released`})`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, pending_license_id, fingerprint)
      VALUES (${PENDING_DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'pending register', 'pos', 'pending_approval', NULL, ${LIC}, ${`${FP}_pending`})`;
    _resetLicenseKeyAttemptLimitForTests();

    const stream = new Writable({
      write(chunk, _enc, cb) {
        logLines.push(String(chunk));
        cb();
      },
    });
    app = Fastify({ logger: { ...buildSecureLoggerOptions({ level: "info" }), stream } as never });
    await registerCloudApiAuthHook(app);
    await registerPublicLicenseRoutes(app);
    await registerPosEmployeeRoutes(app);
    await registerPosCatalogRoutes(app);
    await registerPosSyncRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    const log = logLines.join("");
    expect(log.length).toBeGreaterThan(0);
    for (const k of [OLD_KEY, OTHER_KEY, WRONG_KEY, newKey].filter(Boolean)) expect(log, "api log").not.toContain(k);
    if (oldToken) expect(log).not.toContain(oldToken);
    await cleanup();
    await sql.end();
  });

  it("recovers the existing station after an in-place key rotation", async () => {
    // Activated station with a working employee session.
    const first = await login(OLD_KEY);
    expect(first.statusCode).toBe(200);
    oldToken = first.json().token;
    expect((await session(oldToken, OLD_KEY)).statusCode).toBe(200);
    expect((await heartbeat(DEV, OLD_KEY)).statusCode).toBe(200);
    const auditBefore = await sql`SELECT id, event_type, session_id, revocation_reason FROM employee_auth_events WHERE org_id = ${ORG}::uuid ORDER BY created_at, id`;
    expect(auditBefore.length).toBeGreaterThan(0);
    const before = await snapshot();
    // (Inserted after login, which itself ends every open session on the device.)
    // A session that already expired before the rotation: it must be left as it is.
    await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, token_hash, issued_at, expires_at)
      VALUES (${EXPIRED_SESSION}::uuid, ${ORG}::uuid, ${EMP}::uuid, ${DEV}::uuid, 'synthetic-expired-hash', NOW() - interval '2 days', NOW() - interval '1 day')`;

    const rotated = await rotateLicenseKey({ licenseId: LIC, reason: "LICENSE.RECOVERY.1 test", actor: "vitest" });
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    newKey = rotated.newKey;
    // LICENSE.RECOVERY.1a: the active session was revoked in the rotation transaction.
    expect(rotated.sessionsRevoked).toBe(1);
    const sessions = await sql`SELECT id, revoked_at, revocation_reason FROM employee_sessions WHERE org_id = ${ORG}::uuid ORDER BY issued_at`;
    const expired = sessions.find((s) => s.id === EXPIRED_SESSION);
    expect(expired).toMatchObject({ revoked_at: null, revocation_reason: null });
    const live = sessions.filter((s) => s.id !== EXPIRED_SESSION);
    expect(live).toHaveLength(1);
    expect(live[0].revoked_at).not.toBeNull();
    expect(live[0].revocation_reason).toBe(LICENSE_KEY_ROTATED_SESSION_REASON);
    const rotatedSessionId = live[0].id;

    // Old key: station locked, employee session and PIN login rejected (the deadlock).
    expect((await verify(OLD_KEY)).json()).toMatchObject({ ok: false, reason: "license_not_found" });
    expect((await session(oldToken, OLD_KEY)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await login(OLD_KEY)).statusCode).toBeGreaterThanOrEqual(400);
    expect([401, 403]).toContain((await catalog(OLD_KEY)).statusCode);
    expect([401, 403]).toContain((await pull(OLD_KEY)).statusCode);

    // The revoked session stays invalid even with the NEW key.
    expect((await session(oldToken, newKey)).statusCode).toBeGreaterThanOrEqual(400);

    // Audit: earlier rows untouched, exactly one SESSION_REVOKED for the rotated session.
    const auditAfter = await sql`SELECT id, event_type, session_id, revocation_reason, metadata FROM employee_auth_events WHERE org_id = ${ORG}::uuid ORDER BY created_at, id`;
    for (const row of auditBefore) {
      expect(auditAfter.find((a) => a.id === row.id)).toMatchObject({ event_type: row.event_type, session_id: row.session_id });
    }
    const revokedEvents = auditAfter.filter((a) => a.event_type === "SESSION_REVOKED" && a.session_id === rotatedSessionId);
    expect(revokedEvents).toHaveLength(1);
    expect(revokedEvents[0]).toMatchObject({ revocation_reason: LICENSE_KEY_ROTATED_SESSION_REASON, metadata: { flow: "license_key_rotation" } });
    for (const k of [OLD_KEY, newKey]) expect(JSON.stringify(auditAfter)).not.toContain(k);

    // Heartbeat: rotated / wrong / missing key cannot refresh the active device.
    const hbBefore = await lastHeartbeat(DEV);
    const hbOld = await heartbeat(DEV, OLD_KEY);
    expect(hbOld.statusCode).toBe(403);
    expect(hbOld.json()).toEqual({ ok: false, error: "invalid_license" });
    expect((await heartbeat(DEV, OTHER_KEY)).statusCode).toBe(403);
    const hbNone = await heartbeat(DEV);
    expect(hbNone.statusCode).toBe(401);
    expect(hbNone.json()).toMatchObject({ ok: false, error: "license_key_required" });
    expect(await lastHeartbeat(DEV)).toEqual(hbBefore);
    // Released / pending registers keep answering with their state; nothing is written.
    const rel = await heartbeat(RELEASED_DEV, newKey);
    expect(rel.statusCode).toBe(403);
    expect(rel.json()).toMatchObject({ ok: false, code: "DEVICE_RELEASED" });
    expect((await heartbeat(RELEASED_DEV)).json()).toMatchObject({ code: "DEVICE_RELEASED" });
    expect((await heartbeat(PENDING_DEV)).json()).toMatchObject({ code: "DEVICE_PENDING_APPROVAL" });
    expect(await lastHeartbeat(RELEASED_DEV)).toBeNull();
    expect(await lastHeartbeat(PENDING_DEV)).toBeNull();

    // Wrong or foreign keys cannot claim this device.
    expect((await verify(WRONG_KEY)).json()).toMatchObject({ ok: false, reason: "license_not_found" });
    const foreign = await verify(OTHER_KEY);
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toMatchObject({ ok: false });
    expect(JSON.stringify(foreign.json())).toMatch(/DEVICE_LICENSE_MISMATCH/);
    expect((await verify(newKey, OTHER_DEV)).statusCode).toBe(403);

    // Recovery: new key + existing device id → same active device, same seat count.
    const recovered = await verify(newKey);
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({ ok: true, device: { id: DEV, status: "active" }, devices: { used: 1, limit: 2 } });

    // Fresh PIN login, session, catalog and sync with the new key.
    const fresh = await login(newKey);
    expect(fresh.statusCode).toBe(200);
    expect((await session(fresh.json().token, newKey)).statusCode).toBe(200);
    expect([401, 403]).not.toContain((await catalog(newKey)).statusCode);
    expect((await pull(newKey)).statusCode).toBe(200);
    const hbNew = await heartbeat(DEV, newKey);
    expect(hbNew.statusCode).toBe(200);
    expect(hbNew.json()).toMatchObject({ ok: true, device: { id: DEV, stationCode: "K91" } });
    expect(await lastHeartbeat(DEV)).not.toEqual(hbBefore);

    // Nothing else changed: no new device, seat, station code or assignment.
    expect(await snapshot()).toEqual(before);
    const devices = await sql`SELECT count(*)::int AS n FROM devices WHERE license_id = ${LIC}`;
    expect(devices[0].n).toBe(1);
    const [station] = await sql`SELECT station_code FROM devices WHERE id = ${DEV}::uuid`;
    expect(station.station_code).toBe("K91");
  });

  it("throttles key guessing per source address without locking other stations", async () => {
    _resetLicenseKeyAttemptLimitForTests();
    const fromAttacker = (key: string, url = "/licenses/verify") =>
      app.inject({
        method: "POST",
        url,
        remoteAddress: "198.51.100.7",
        payload: url === "/licenses/verify" ? { key, deviceId: DEV } : { licenseKey: key, deviceName: "x", fingerprint: "dev_guess" },
      });
    const fromShop = (key: string) =>
      app.inject({ method: "POST", url: "/licenses/verify", remoteAddress: "203.0.113.20", payload: { key, deviceId: DEV } });

    // A locked station re-sending its one stale key is never throttled.
    for (let i = 0; i < 25; i++) expect((await fromShop(OLD_KEY)).statusCode).toBe(200);

    // Distinct guesses (verify and bind share the limit) end in 429 + Retry-After.
    for (let i = 0; i < LICENSE_KEY_MAX_DISTINCT_FAILURES - 1; i++) {
      const res = await fromAttacker(`SYNT-GUES-${String(i).padStart(4, "0")}-ZZZZ`, i % 2 ? "/devices/bind" : "/licenses/verify");
      expect(res.statusCode).toBe(200);
    }
    expect((await fromAttacker("SYNT-GUES-LAST-ZZZZ")).statusCode).toBe(200);
    const blocked = await fromAttacker(newKey);
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(blocked.json()).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(JSON.stringify(blocked.json())).not.toContain(newKey);
    expect((await fromAttacker(newKey, "/devices/bind")).statusCode).toBe(429);

    // The legitimate station (other source) still recovers; heartbeat is not throttled.
    const ok = await fromShop(newKey);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, device: { id: DEV } });
    expect((await heartbeat(DEV, newKey)).statusCode).toBe(200);
    _resetLicenseKeyAttemptLimitForTests();
  });
});
