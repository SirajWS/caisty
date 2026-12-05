import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EMPLOYEE_PIN_ALGORITHM, hashEmployeePin } from "../../lib/employees/employeeCredentials.js";
import { signEmployeeSessionToken } from "../../lib/employees/employeeSessionToken.js";
import { registerCloudApiAuthHook } from "../../lib/registerCloudApiAuthHook.js";
import { registerPosEmployeeManagementRoutes } from "../pos-employee-management.js";
import { registerPosEmployeeRoutes } from "../pos-employees.js";

/**
 * EMP.1g — employee security verification through the production HTTP stack
 * (global auth hook + POS employee routes). Live PostgreSQL, isolated
 * organizations removed afterwards; skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "e91a0001-aaaa-4aa1-8a01-0000000e91a1";
const CUST = "e91a0002-aaaa-4aa1-8a01-0000000e91a2";
const LIC = "e91a0003-aaaa-4aa1-8a01-0000000e91a3";
const DEV = "e91a0004-aaaa-4aa1-8a01-0000000e91a4";
const ADMIN = "e91a0005-aaaa-4aa1-8a01-0000000e91a5";
const CASHIER = "e91a0006-aaaa-4aa1-8a01-0000000e91a6"; // PIN reset target
const BRUTE = "e91a0007-aaaa-4aa1-8a01-0000000e91a7"; // throttling target
const OTHER_ORG = "e91a0008-aaaa-4aa1-8a01-0000000e91a8";
const OTHER_CUST = "e91a0009-aaaa-4aa1-8a01-0000000e91a9";
const OTHER_LIC = "e91a000a-aaaa-4aa1-8a01-0000000e91aa";
const OTHER_DEV = "e91a000b-aaaa-4aa1-8a01-0000000e91ab";
const OTHER_ADMIN = "e91a000c-aaaa-4aa1-8a01-0000000e91ac";
const KEY = "CSTY-EMP-1G-ISO";
const OTHER_KEY = "CSTY-EMP-1G-OTH";
const PIN = "4826";

describe.skipIf(!LIVE)("EMP.1g live employee security", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  let merchantBefore: unknown;

  const merchantCounts = async () =>
    (
      await sql`SELECT
        (SELECT count(*)::int FROM employees WHERE org_id = ${MERCHANT_ORG}::uuid) AS employees,
        (SELECT count(*)::int FROM employee_management_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS events,
        (SELECT count(*)::int FROM employee_sessions WHERE org_id = ${MERCHANT_ORG}::uuid) AS sessions,
        (SELECT count(*)::int FROM employee_auth_attempts WHERE org_id = ${MERCHANT_ORG}::uuid) AS attempts`
    )[0];

  async function cleanup() {
    for (const orgId of [ORG, OTHER_ORG]) {
      await sql`DELETE FROM employee_management_events WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_permission_overrides WHERE org_id = ${orgId}::uuid`;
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
      await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
    }
  }

  const login = (employeeId: string, pin: string, device = DEV, key = KEY) =>
    app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: { deviceId: device, licenseKey: key, employeeId, pin },
    });

  const sessionCheck = (token: string, device = DEV, key = KEY) =>
    app.inject({
      method: "GET",
      url: `/pos/employees/session?deviceId=${device}&licenseKey=${key}`,
      headers: { authorization: `Bearer ${token}` },
    });

  const manage = (token: string, method: "GET" | "POST", path = "", body?: Record<string, unknown>, device = DEV, key = KEY) =>
    app.inject({
      method,
      url: `/pos/employees/manage${path}`,
      headers: { "x-device-id": device, "x-license-key": key, authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { payload: body }),
    });

  async function issueSession(employeeId: string, orgId: string, deviceId: string, expired = false) {
    const sid = crypto.randomUUID();
    const signed = signEmployeeSessionToken({ sessionId: sid, orgId, employeeId, deviceId });
    const expiresAt = expired ? new Date(Date.now() - 60_000) : signed.expiresAt;
    await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
      VALUES (${sid}::uuid, ${orgId}::uuid, ${employeeId}::uuid, ${deviceId}::uuid, NOW() - interval '2 minutes', ${expiresAt}, ${signed.tokenHash})`;
    return signed.token;
  }

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    await cleanup();
    merchantBefore = await merchantCounts();
    for (const [orgId, custId, slug, lic, key, dev] of [
      [ORG, CUST, "emp-1g-iso", LIC, KEY, DEV],
      [OTHER_ORG, OTHER_CUST, "emp-1g-other", OTHER_LIC, OTHER_KEY, OTHER_DEV],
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
      VALUES (${ADMIN}::uuid, ${ORG}::uuid, 'Admin 1g', 'ADMIN', 'active'),
             (${CASHIER}::uuid, ${ORG}::uuid, 'Cashier 1g', 'CASHIER', 'active'),
             (${BRUTE}::uuid, ${ORG}::uuid, 'Brute 1g', 'CASHIER', 'active'),
             (${OTHER_ADMIN}::uuid, ${OTHER_ORG}::uuid, 'Other admin 1g', 'ADMIN', 'active')`;
    const hashed = await hashEmployeePin(PIN);
    for (const [employeeId, orgId, dev] of [
      [ADMIN, ORG, DEV], [CASHIER, ORG, DEV], [BRUTE, ORG, DEV], [OTHER_ADMIN, OTHER_ORG, OTHER_DEV],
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
    await cleanup();
    expect(await merchantCounts()).toEqual(merchantBefore);
    await sql.end();
  });

  it("refuses legacy six-digit PINs and locks out after repeated wrong PINs", async () => {
    for (const legacy of ["999999", "123456"]) {
      const res = await login(BRUTE, legacy);
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.json().ok).toBe(false);
      expect(res.json().token).toBeUndefined();
    }
    let last = await login(BRUTE, "0000");
    for (let i = 0; i < 6 && last.statusCode !== 429; i += 1) last = await login(BRUTE, "0000");
    expect(last.statusCode).toBe(429);
    expect(last.json().code).toBe("RATE_LIMITED");
    expect(Number(last.headers["retry-after"])).toBeGreaterThan(0);
    // Even the correct PIN is refused while locked out.
    const correct = await login(BRUTE, PIN);
    expect(correct.statusCode).toBe(429);
    expect(correct.json().token).toBeUndefined();
    const [attempts] = await sql`SELECT max(locked_until) AS locked FROM employee_auth_attempts WHERE org_id = ${ORG}::uuid`;
    expect(new Date(attempts.locked).getTime()).toBeGreaterThan(Date.now());
    // The lockout never writes PINs anywhere.
    const dump = JSON.stringify(await sql`SELECT * FROM employee_auth_attempts WHERE org_id = ${ORG}::uuid`);
    expect(dump).not.toMatch(/"(0000|4826|999999)"/);
  });

  it("a POS PIN reset ends the target's live session; the new PIN works, the old one does not", async () => {
    const first = await login(CASHIER, PIN);
    expect(first.statusCode).toBe(200);
    const cashierToken = first.json().token as string;
    expect((await sessionCheck(cashierToken)).statusCode).toBe(200);

    const adminLogin = await login(ADMIN, PIN);
    const adminToken = adminLogin.json().token as string;
    const reset = await manage(adminToken, "POST", `/${CASHIER}/reset-pin`, { pin: "7391" });
    expect(reset.statusCode).toBe(200);

    expect((await sessionCheck(cashierToken)).statusCode).toBe(401);
    expect((await login(CASHIER, PIN)).statusCode).toBe(401);
    expect((await login(CASHIER, "7391")).statusCode).toBe(200);
    const [audit] = await sql`SELECT actor_type, actor_id, device_id, metadata FROM employee_management_events
      WHERE org_id = ${ORG}::uuid AND action = 'employee.pin_rotated' AND target_employee_id = ${CASHIER}::uuid`;
    expect(audit).toMatchObject({ actor_type: "employee_admin", actor_id: ADMIN, device_id: DEV });
    expect(JSON.stringify(audit.metadata)).not.toMatch(/7391|4826/);
  });

  it("rejects expired sessions and sessions of another organization or device", async () => {
    const expired = await issueSession(ADMIN, ORG, DEV, true);
    const expiredCheck = await sessionCheck(expired);
    const expiredManage = await manage(expired, "GET");
    const foreign = await issueSession(OTHER_ADMIN, OTHER_ORG, OTHER_DEV);
    const foreignCheck = await sessionCheck(foreign); // presented on our device
    const crossList = await manage(foreign, "GET");
    for (const res of [expiredCheck, expiredManage]) {
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe("SESSION_EXPIRED");
    }
    for (const res of [foreignCheck, crossList]) {
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("SESSION_DEVICE_MISMATCH");
    }
    expect(JSON.stringify(crossList.json())).not.toMatch(/Admin 1g|Cashier 1g/);
    // The foreign admin sees only their own organization on their own device.
    const own = await manage(foreign, "GET", "", undefined, OTHER_DEV, OTHER_KEY);
    expect(own.statusCode).toBe(200);
    const names = own.json().employees.map((e: { displayName: string }) => e.displayName);
    expect(names).toEqual(["Other admin 1g"]);
  });

  it("never accepts device credentials or non-employee bearers as employee authorization", async () => {
    const noBearer = await app.inject({
      method: "GET",
      url: "/pos/employees/manage",
      headers: { "x-device-id": DEV, "x-license-key": KEY },
    });
    expect(noBearer.statusCode).toBe(401);
    const garbage = await manage("not-a-session-token", "GET");
    expect(garbage.statusCode).toBe(401);
  });
});
