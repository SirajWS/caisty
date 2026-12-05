import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { __setEmployeeAuthEventWriterForTests } from "../../lib/employees/employeeAuthEvents.js";
import { EMPLOYEE_PIN_ALGORITHM, hashEmployeePin } from "../../lib/employees/employeeCredentials.js";
import { signEmployeeSessionToken } from "../../lib/employees/employeeSessionToken.js";
import { registerCloudApiAuthHook } from "../../lib/registerCloudApiAuthHook.js";
import { registerPosEmployeeManagementRoutes } from "../pos-employee-management.js";
import { registerPosEmployeeRoutes } from "../pos-employees.js";

/**
 * AUDIT.LOGIN.1 — employee authentication audit through the production HTTP
 * stack (global auth hook + POS employee routes). Live PostgreSQL with
 * migration 048; isolated organizations removed afterwards (their audit rows go
 * with them through the orgs cascade). Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "a0d10001-bbbb-4bb1-8b01-00000a0d1001";
const CUST = "a0d10002-bbbb-4bb1-8b01-00000a0d1002";
const LIC = "a0d10003-bbbb-4bb1-8b01-00000a0d1003";
const DEV = "a0d10004-bbbb-4bb1-8b01-00000a0d1004";
const CASHIER = "a0d10005-bbbb-4bb1-8b01-00000a0d1005";
const BRUTE = "a0d10006-bbbb-4bb1-8b01-00000a0d1006";
const LOCKER = "a0d10007-bbbb-4bb1-8b01-00000a0d1007";
const INACTIVE = "a0d10008-bbbb-4bb1-8b01-00000a0d1008";
const OTHER_ORG = "a0d10009-bbbb-4bb1-8b01-00000a0d1009";
const OTHER_CUST = "a0d1000a-bbbb-4bb1-8b01-00000a0d100a";
const OTHER_LIC = "a0d1000b-bbbb-4bb1-8b01-00000a0d100b";
const OTHER_DEV = "a0d1000c-bbbb-4bb1-8b01-00000a0d100c";
const OTHER_EMP = "a0d1000d-bbbb-4bb1-8b01-00000a0d100d";
const UNKNOWN = "a0d1ffff-bbbb-4bb1-8b01-00000a0dffff";
const KEY = "CSTY-AUDIT-LOGIN-1";
const OTHER_KEY = "CSTY-AUDIT-LOGIN-1-OTH";
const PIN = "4826";

type Row = Record<string, unknown> & { event_type: string };

describe.skipIf(!LIVE)("AUDIT.LOGIN.1 live employee authentication audit", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  let merchantBefore: unknown;
  const tokens: string[] = [];

  const merchantCounts = async () =>
    (
      await sql`SELECT
        (SELECT count(*)::int FROM employee_auth_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS auth_events,
        (SELECT count(*)::int FROM employee_sessions WHERE org_id = ${MERCHANT_ORG}::uuid) AS sessions,
        (SELECT count(*)::int FROM employee_auth_attempts WHERE org_id = ${MERCHANT_ORG}::uuid) AS attempts`
    )[0];

  async function cleanup() {
    for (const orgId of [ORG, OTHER_ORG]) {
      await sql`DELETE FROM employee_management_events WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_sessions WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_auth_attempts WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_device_assignments WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_credentials WHERE employee_id IN (SELECT id FROM employees WHERE org_id = ${orgId}::uuid)`;
      await sql`DELETE FROM employees WHERE org_id = ${orgId}::uuid`;
    }
    await sql`DELETE FROM devices WHERE id IN (${DEV}::uuid, ${OTHER_DEV}::uuid)`;
    await sql`DELETE FROM licenses WHERE id IN (${LIC}, ${OTHER_LIC})`;
    for (const [orgId, custId] of [[ORG, CUST], [OTHER_ORG, OTHER_CUST]]) {
      await sql`DELETE FROM organization_owners WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM business_profiles WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM customers WHERE id = ${custId}::uuid`;
      // Removing the organization cascades its append-only audit rows.
      await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
    }
  }

  const events = async (orgId = ORG) =>
    (await sql`SELECT * FROM employee_auth_events WHERE org_id = ${orgId}::uuid ORDER BY created_at, id`) as unknown as Row[];
  const ofType = async (type: string, orgId = ORG) => (await events(orgId)).filter((e) => e.event_type === type);

  const login = (employeeId: string, pin: string, extra: Record<string, unknown> = {}, device = DEV, key = KEY) =>
    app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: { deviceId: device, licenseKey: key, employeeId, pin, ...extra },
    });
  const unlock = (token: string | null, pin: string, extra: Record<string, unknown> = {}) =>
    app.inject({
      method: "POST",
      url: "/pos/employees/unlock",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: { deviceId: DEV, licenseKey: KEY, pin, ...extra },
    });
  const sessionCheck = (token: string, device = DEV, key = KEY) =>
    app.inject({
      method: "GET",
      url: `/pos/employees/session?deviceId=${device}&licenseKey=${key}`,
      headers: { authorization: `Bearer ${token}` },
    });
  const logout = (token: string) =>
    app.inject({
      method: "POST",
      url: "/pos/employees/logout",
      headers: { authorization: `Bearer ${token}` },
      payload: { deviceId: DEV, licenseKey: KEY },
    });

  async function loginToken(employeeId: string) {
    const res = await login(employeeId, PIN);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    tokens.push(body.token);
    return body as { token: string; sessionId: string };
  }

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    const [table] = await sql`SELECT to_regclass('public.employee_auth_events') AS t`;
    if (!table?.t) throw new Error("migration 048 (employee_auth_events) is not applied");
    await cleanup();
    merchantBefore = await merchantCounts();
    for (const [orgId, custId, slug, lic, key, dev] of [
      [ORG, CUST, "audit-login-1", LIC, KEY, DEV],
      [OTHER_ORG, OTHER_CUST, "audit-login-1-other", OTHER_LIC, OTHER_KEY, OTHER_DEV],
    ]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
      await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${orgId}::uuid, ${custId}::uuid, 'sole_customer_claim')`;
      await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${orgId}::uuid, ${slug}, 'TND', 'TN')`;
      await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
        VALUES (${lic}, ${orgId}::uuid, ${custId}::uuid, ${key}, 'pro', 2, 'active')`;
      await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
        VALUES (${dev}::uuid, ${orgId}::uuid, ${custId}::uuid, ${slug}, 'pos', 'active', ${lic})`;
    }
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${CASHIER}::uuid, ${ORG}::uuid, 'Cashier audit', 'CASHIER', 'active'),
             (${BRUTE}::uuid, ${ORG}::uuid, 'Brute audit', 'CASHIER', 'active'),
             (${LOCKER}::uuid, ${ORG}::uuid, 'Locker audit', 'CASHIER', 'active'),
             (${INACTIVE}::uuid, ${ORG}::uuid, 'Inactive audit', 'CASHIER', 'inactive'),
             (${OTHER_EMP}::uuid, ${OTHER_ORG}::uuid, 'Other audit', 'ADMIN', 'active')`;
    const hashed = await hashEmployeePin(PIN);
    for (const [employeeId, orgId, dev] of [
      [CASHIER, ORG, DEV], [BRUTE, ORG, DEV], [LOCKER, ORG, DEV], [INACTIVE, ORG, DEV], [OTHER_EMP, OTHER_ORG, OTHER_DEV],
    ]) {
      await sql`INSERT INTO employee_credentials (employee_id, org_id, pin_hash, pin_algorithm)
        VALUES (${employeeId}::uuid, ${orgId}::uuid, ${hashed.pinHash}, ${EMPLOYEE_PIN_ALGORITHM})`;
      await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${orgId}::uuid, ${employeeId}::uuid, ${dev}::uuid)`;
    }
    app = Fastify();
    await registerCloudApiAuthHook(app);
    await registerPosEmployeeRoutes(app);
    await registerPosEmployeeManagementRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    const pinHashes = (await sql`SELECT pin_hash FROM employee_credentials WHERE org_id IN (${ORG}::uuid, ${OTHER_ORG}::uuid)`).map((r) => String(r.pin_hash));
    // Sensitive-data protection across every audit row written by this suite.
    const dump = JSON.stringify([...(await events(ORG)), ...(await events(OTHER_ORG))]);
    expect(dump).not.toMatch(/"(0000|4826|999999|1234)"/);
    expect(dump.toLowerCase()).not.toContain("bearer");
    expect(dump).not.toContain(KEY);
    for (const token of tokens) expect(dump).not.toContain(token);
    for (const hash of pinHashes) expect(dump).not.toContain(hash);
    await cleanup();
    expect((await sql`SELECT count(*)::int AS n FROM employee_auth_events WHERE org_id IN (${ORG}::uuid, ${OTHER_ORG}::uuid)`)[0].n).toBe(0);
    expect(await merchantCounts()).toEqual(merchantBefore);
    await sql.end();
  });

  it("records LOGIN_SUCCESS with verified organization, employee, device, session and request id", async () => {
    const res = await login(CASHIER, PIN);
    expect(res.statusCode).toBe(200);
    tokens.push(res.json().token);
    const [row] = await ofType("LOGIN_SUCCESS");
    expect(row).toMatchObject({
      org_id: ORG,
      employee_id: CASHIER,
      device_id: DEV,
      session_id: res.json().sessionId,
      reason_code: "pin_verified",
      metadata: { flow: "login" },
    });
    expect(String(row.request_id)).toMatch(/^req-/);
    expect(row.id).toBeTruthy();
    expect(row.created_at).toBeTruthy();
  });

  it("records LOGIN_FAILED without exposing or fabricating identities", async () => {
    const wrong = await login(CASHIER, "0000");
    const unknown = await login(UNKNOWN, PIN);
    const foreign = await login(OTHER_EMP, PIN); // employee of another organization
    const inactive = await login(INACTIVE, PIN);
    for (const res of [wrong, unknown, foreign, inactive]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ ok: false, code: "AUTH_FAILED", message: "Employee authentication failed." });
    }
    const failed = await ofType("LOGIN_FAILED");
    expect(failed.map((e) => [e.reason_code, e.employee_id])).toEqual([
      ["wrong_pin", CASHIER],
      ["unknown_employee", null],
      ["unknown_employee", null],
      ["employee_inactive", INACTIVE],
    ]);
    const dump = JSON.stringify(await events());
    expect(dump).not.toContain(UNKNOWN);
    expect(dump).not.toContain(OTHER_EMP);
    // Requests rejected before throttling applies are collapsed per window.
    await login(CASHIER, "12");
    await login(CASHIER, "12");
    await login("", PIN);
    const collapsed = (await ofType("LOGIN_FAILED")).filter((e) => e.reason_code !== "wrong_pin" && e.reason_code !== "unknown_employee" && e.reason_code !== "employee_inactive");
    expect(collapsed.map((e) => e.reason_code).sort()).toEqual(["employee_missing", "invalid_pin_format"]);
    // Clear the failure counters so later tests start fresh.
    await sql`DELETE FROM employee_auth_attempts WHERE org_id = ${ORG}::uuid`;
  });

  it("records the lockout once per window and keeps the existing throttling", async () => {
    let last = await login(BRUTE, "0000");
    for (let i = 0; i < 6 && last.statusCode !== 429; i += 1) last = await login(BRUTE, "0000");
    expect(last.statusCode).toBe(429);
    expect(Number(last.headers["retry-after"])).toBeGreaterThan(0);
    for (let i = 0; i < 4; i += 1) expect((await login(BRUTE, PIN)).statusCode).toBe(429);
    const throttled = await ofType("LOGIN_THROTTLED");
    expect(throttled).toHaveLength(1);
    expect(throttled[0]).toMatchObject({ employee_id: BRUTE, device_id: DEV, reason_code: "lockout_started" });
    expect((await ofType("LOGIN_FAILED")).filter((e) => e.employee_id === BRUTE).length).toBeLessThanOrEqual(5);
    await sql`DELETE FROM employee_auth_attempts WHERE org_id = ${ORG}::uuid`;
  });

  it("unlock: server-verified UNLOCK_SUCCESS / UNLOCK_FAILED; a client flag cannot claim an unlock", async () => {
    const first = await loginToken(LOCKER);
    const bad = await unlock(first.token, "0000");
    expect(bad.statusCode).toBe(401);
    const ok = await unlock(first.token, PIN, { employeeId: CASHIER }); // body employee is ignored
    expect(ok.statusCode).toBe(200);
    expect(ok.json().employee.id).toBe(LOCKER);
    tokens.push(ok.json().token);
    const [failed] = await ofType("UNLOCK_FAILED");
    expect(failed).toMatchObject({ employee_id: LOCKER, reason_code: "wrong_pin", metadata: { flow: "unlock" } });
    const [success] = await ofType("UNLOCK_SUCCESS");
    expect(success).toMatchObject({
      employee_id: LOCKER,
      session_id: ok.json().sessionId,
      reason_code: "pin_verified_unlock",
      metadata: { flow: "unlock", replacedSessionId: first.sessionId },
    });
    const [old] = await sql`SELECT revoked_at, revocation_reason FROM employee_sessions WHERE id = ${first.sessionId}::uuid`;
    expect(old.revoked_at).toBeTruthy();
    expect(old.revocation_reason).toBe("unlock");
    // The locked session is recorded as revoked when it is replaced.
    const [replacedRow] = (await ofType("SESSION_REVOKED")).filter((e) => e.session_id === first.sessionId);
    expect(replacedRow).toMatchObject({ employee_id: LOCKER, reason_code: "session_replaced", revocation_reason: "unlock" });

    // A login request claiming to be an unlock is still a login.
    const spoof = await login(LOCKER, PIN, { mode: "unlock", unlock: true });
    expect(spoof.statusCode).toBe(200);
    tokens.push(spoof.json().token);
    expect(await ofType("UNLOCK_SUCCESS")).toHaveLength(1);

    // No valid session → no unlock and no unlock event.
    expect((await unlock(null, PIN)).statusCode).toBe(401);
    expect((await unlock("not-a-token", PIN)).statusCode).toBe(401);
    expect(await ofType("UNLOCK_SUCCESS")).toHaveLength(1);
    expect(await ofType("UNLOCK_FAILED")).toHaveLength(1);
  });

  it("unlock never revives a revoked session; SESSION_REVOKED is recorded once", async () => {
    const replaced = await loginToken(LOCKER);
    await loginToken(LOCKER); // same device: replaces (revokes) the first session
    for (let i = 0; i < 3; i += 1) {
      const res = await unlock(replaced.token, PIN);
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe("SESSION_REVOKED");
    }
    expect((await sessionCheck(replaced.token)).statusCode).toBe(401);
    const revoked = (await ofType("SESSION_REVOKED")).filter((e) => e.session_id === replaced.sessionId);
    expect(revoked).toHaveLength(1);
    expect(revoked[0]).toMatchObject({ employee_id: LOCKER, device_id: DEV, revocation_reason: "employee_switch" });
    expect((await ofType("UNLOCK_SUCCESS")).filter((e) => e.session_id === replaced.sessionId)).toHaveLength(0);
  });

  it("records a same-device employee switch when the replaced session is revoked", async () => {
    const before = await loginToken(CASHIER);
    await loginToken(LOCKER); // another employee signs in on the same device
    const atSwitch = (await ofType("SESSION_REVOKED")).filter((e) => e.session_id === before.sessionId);
    expect(atSwitch).toHaveLength(1);
    expect(atSwitch[0]).toMatchObject({
      employee_id: CASHIER,
      device_id: DEV,
      reason_code: "session_replaced",
      revocation_reason: "employee_switch",
    });
    expect(String(atSwitch[0].request_id)).toMatch(/^req-/);
    // Reusing the replaced token later adds no second event.
    for (let i = 0; i < 3; i += 1) expect((await sessionCheck(before.token)).statusCode).toBe(401);
    expect((await ofType("SESSION_REVOKED")).filter((e) => e.session_id === before.sessionId)).toHaveLength(1);
  });

  it("records LOGOUT once; later use of the logged-out session is SESSION_REVOKED once", async () => {
    const s = await loginToken(CASHIER);
    expect((await logout(s.token)).json()).toEqual({ ok: true, revoked: true });
    expect((await logout(s.token)).json()).toEqual({ ok: true, revoked: false });
    for (let i = 0; i < 3; i += 1) expect((await sessionCheck(s.token)).statusCode).toBe(401);
    const logouts = (await ofType("LOGOUT")).filter((e) => e.session_id === s.sessionId);
    expect(logouts).toHaveLength(1);
    expect(logouts[0]).toMatchObject({ employee_id: CASHIER, revocation_reason: "logout" });
    const revoked = (await ofType("SESSION_REVOKED")).filter((e) => e.session_id === s.sessionId);
    expect(revoked).toHaveLength(1);
    expect(revoked[0].revocation_reason).toBe("logout");
  });

  it("records SESSION_EXPIRED once for expired tokens (JWT and stored expiry)", async () => {
    const sid = crypto.randomUUID();
    const signed = signEmployeeSessionToken({ sessionId: sid, orgId: ORG, employeeId: CASHIER, deviceId: DEV, ttlSeconds: -60 });
    await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
      VALUES (${sid}::uuid, ${ORG}::uuid, ${CASHIER}::uuid, ${DEV}::uuid, NOW() - interval '2 hours', NOW() - interval '1 minute', ${signed.tokenHash})`;
    tokens.push(signed.token);
    for (let i = 0; i < 3; i += 1) {
      const res = await sessionCheck(signed.token);
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe("TOKEN_EXPIRED");
    }
    expect((await unlock(signed.token, PIN)).statusCode).toBe(401);
    expect((await logout(signed.token)).statusCode).toBe(401);
    const expired = (await ofType("SESSION_EXPIRED")).filter((e) => e.session_id === sid);
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ employee_id: CASHIER, device_id: DEV, reason_code: "session_expired" });
    // A forged token for a real session id is never audited.
    const forged = `${signed.token.slice(0, -4)}AAAA`;
    await sessionCheck(forged);
    expect((await ofType("SESSION_EXPIRED")).filter((e) => e.session_id === sid)).toHaveLength(1);
  });

  it("keeps organizations isolated", async () => {
    const other = await login(OTHER_EMP, PIN, {}, OTHER_DEV, OTHER_KEY);
    expect(other.statusCode).toBe(200);
    tokens.push(other.json().token);
    // The other organization's session presented on our device: rejected, not audited for either side.
    const before = (await events(ORG)).length;
    expect((await sessionCheck(other.json().token)).statusCode).toBe(403);
    expect((await unlock(other.json().token, PIN)).statusCode).toBe(403);
    expect((await events(ORG)).length).toBe(before);
    const otherEvents = await events(OTHER_ORG);
    expect(otherEvents.map((e) => e.event_type)).toEqual(["LOGIN_SUCCESS"]);
    expect(otherEvents.every((e) => e.org_id === OTHER_ORG && e.device_id === OTHER_DEV)).toBe(true);
    expect((await events(ORG)).every((e) => e.org_id === ORG && (e.device_id === null || e.device_id === DEV))).toBe(true);
  });

  it("is append-only: updates, deletes and truncation are rejected", async () => {
    const [row] = await events();
    await expect(sql`UPDATE employee_auth_events SET reason_code = 'tampered' WHERE id = ${row.id as string}::uuid`).rejects.toThrow(/append-only/);
    await expect(sql`DELETE FROM employee_auth_events WHERE id = ${row.id as string}::uuid`).rejects.toThrow(/append-only/);
    await expect(sql`TRUNCATE employee_auth_events`).rejects.toThrow(/append-only/);
    // No session-setting escape hatch.
    await expect(
      sql.begin(async (tx) => {
        await tx`SET LOCAL caisty.auth_audit_maintenance = 'on'`;
        await tx`DELETE FROM employee_auth_events WHERE id = ${row.id as string}::uuid`;
      }),
    ).rejects.toThrow(/append-only/);
    const [still] = await sql`SELECT reason_code FROM employee_auth_events WHERE id = ${row.id as string}::uuid`;
    expect(still.reason_code).toBe(row.reason_code);
  });

  it("an audit failure never blocks a valid login or weakens throttling", async () => {
    const restore = __setEmployeeAuthEventWriterForTests(async () => {
      throw Object.assign(new Error("db down"), { code: "57P01" });
    });
    try {
      const ok = await login(CASHIER, PIN);
      expect(ok.statusCode).toBe(200);
      tokens.push(ok.json().token);
      let last = await login(BRUTE, "0000");
      for (let i = 0; i < 6 && last.statusCode !== 429; i += 1) last = await login(BRUTE, "0000");
      expect(last.statusCode).toBe(429);
    } finally {
      restore();
    }
    await sql`DELETE FROM employee_auth_attempts WHERE org_id = ${ORG}::uuid`;
  });
});
