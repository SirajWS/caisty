import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { signEmployeeSessionToken } from "../../lib/employees/employeeSessionToken.js";
import { registerCloudApiAuthHook } from "../../lib/registerCloudApiAuthHook.js";
import { registerPosEmployeeManagementRoutes } from "../pos-employee-management.js";
import { registerPosEmployeeRoutes } from "../pos-employees.js";

/**
 * EMP.1f — employee ADMIN manages employees from the POS. Live PostgreSQL,
 * isolated organizations removed afterwards. Host vitest skips this file
 * unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "e91f0001-aaaa-4aa1-8a01-0000000e91f1";
const CUST = "e91f0002-aaaa-4aa1-8a01-0000000e91f2";
const LIC = "e91f0003-aaaa-4aa1-8a01-0000000e91f3";
const DEV = "e91f0004-aaaa-4aa1-8a01-0000000e91f4";
const SIRAJ = "e91f0005-aaaa-4aa1-8a01-0000000e91f5"; // ADMIN acting on the POS
const ADMIN2 = "e91f0006-aaaa-4aa1-8a01-0000000e91f6"; // another ADMIN
const KHALIL = "e91f0007-aaaa-4aa1-8a01-0000000e91f7"; // MANAGER
const ABIR = "e91f0008-aaaa-4aa1-8a01-0000000e91f8"; // CASHIER
const SIRAJ_SID = "e91f0009-aaaa-4aa1-8a01-0000000e91f9";
const KHALIL_SID = "e91f000a-aaaa-4aa1-8a01-0000000e91fa";
const OTHER_ORG = "e91f000b-aaaa-4aa1-8a01-0000000e91fb";
const OTHER_CUST = "e91f000c-aaaa-4aa1-8a01-0000000e91fc";
const OTHER_EMP = "e91f000d-aaaa-4aa1-8a01-0000000e91fd";
const LICENSE_KEY = "CSTY-EMP-1F-ISO";

describe.skipIf(!LIVE)("EMP.1f live POS employee management", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  const tokens: Record<string, string> = {};
  let merchantBefore: unknown;

  const merchantCounts = async () =>
    (
      await sql`SELECT
        (SELECT count(*)::int FROM employees WHERE org_id = ${MERCHANT_ORG}::uuid) AS employees,
        (SELECT count(*)::int FROM employee_permission_overrides WHERE org_id = ${MERCHANT_ORG}::uuid) AS overrides,
        (SELECT count(*)::int FROM employee_management_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS events,
        (SELECT count(*)::int FROM employee_sessions WHERE org_id = ${MERCHANT_ORG}::uuid) AS sessions`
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
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    for (const [orgId, custId] of [[ORG, CUST], [OTHER_ORG, OTHER_CUST]]) {
      await sql`DELETE FROM organization_owners WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM business_profiles WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM customers WHERE id = ${custId}::uuid`;
      await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
    }
  }

  const deviceHeaders = { "x-device-id": DEV, "x-license-key": LICENSE_KEY };

  const pos = (
    method: "GET" | "POST" | "PATCH" | "PUT",
    path: string,
    body?: Record<string, unknown>,
    as: string = SIRAJ,
  ) =>
    app.inject({
      method,
      url: `/pos/employees/manage${path}`,
      headers: { ...deviceHeaders, authorization: `Bearer ${tokens[as]}` },
      ...(body === undefined ? {} : { payload: body }),
    });

  const statusOf = async (id: string) =>
    (await sql<{ status: string; role: string; display_name: string }[]>`
      SELECT status, role, display_name FROM employees WHERE id = ${id}::uuid`)[0];

  const auditRows = async (action: string, target: string) =>
    sql<{ actor_type: string; actor_id: string; device_id: string | null; metadata: Record<string, unknown> }[]>`
      SELECT actor_type, actor_id, device_id, metadata FROM employee_management_events
      WHERE org_id = ${ORG}::uuid AND action = ${action} AND target_employee_id = ${target}::uuid
      ORDER BY created_at`;

  const posSession = (employeeId: string) =>
    app.inject({
      method: "GET",
      url: `/pos/employees/session?deviceId=${DEV}&licenseKey=${LICENSE_KEY}`,
      headers: { authorization: `Bearer ${tokens[employeeId]}` },
    });

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    await cleanup();
    merchantBefore = await merchantCounts();
    for (const [orgId, custId, slug] of [[ORG, CUST, "emp-1f-iso"], [OTHER_ORG, OTHER_CUST, "emp-1f-other"]]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
      await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${orgId}::uuid, ${custId}::uuid, 'sole_customer_claim')`;
      await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${orgId}::uuid, ${slug}, 'TND', 'TN')`;
    }
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, ${LICENSE_KEY}, 'pro', 2, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'E1F', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${SIRAJ}::uuid, ${ORG}::uuid, 'Siraj (1f)', 'ADMIN', 'active'),
             (${ADMIN2}::uuid, ${ORG}::uuid, 'Second admin (1f)', 'ADMIN', 'active'),
             (${KHALIL}::uuid, ${ORG}::uuid, 'Khalil (1f)', 'MANAGER', 'active'),
             (${ABIR}::uuid, ${ORG}::uuid, 'Abir (1f)', 'CASHIER', 'active'),
             (${OTHER_EMP}::uuid, ${OTHER_ORG}::uuid, 'Other org (1f)', 'CASHIER', 'active')`;
    for (const [employeeId, sid] of [[SIRAJ, SIRAJ_SID], [KHALIL, KHALIL_SID]]) {
      await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${ORG}::uuid, ${employeeId}::uuid, ${DEV}::uuid)`;
      const signed = signEmployeeSessionToken({ sessionId: sid, orgId: ORG, employeeId, deviceId: DEV });
      tokens[employeeId] = signed.token;
      await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
        VALUES (${sid}::uuid, ${ORG}::uuid, ${employeeId}::uuid, ${DEV}::uuid, NOW() - interval '1 minute', ${signed.expiresAt}, ${signed.tokenHash})`;
    }
    app = Fastify();
    // EMP.1f.FIX.1: run through the production onRequest auth hook, which
    // rejects employee session tokens on routes not exempted from platform JWT.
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

  it("requires device auth, an employee session and employees.manage", async () => {
    const noDevice = await app.inject({
      method: "GET",
      url: "/pos/employees/manage",
      headers: { authorization: `Bearer ${tokens[SIRAJ]}` },
    });
    expect(noDevice.statusCode).toBe(400);
    const noSession = await app.inject({ method: "GET", url: "/pos/employees/manage", headers: deviceHeaders });
    expect(noSession.statusCode).toBe(401);
    const manager = await pos("GET", "", undefined, KHALIL);
    expect(manager.statusCode).toBe(403);
    expect(manager.json().code).toBe("PERMISSION_DENIED");
    const managerCreate = await pos("POST", "", { displayName: "Nope", role: "CASHIER", pin: "4826" }, KHALIL);
    expect(managerCreate.statusCode).toBe(403);
  });

  it("serves the read-only Cloud role defaults only to an ADMIN with permissions.manage (EMP.1f.CLEANUP.1)", async () => {
    const noDevice = await app.inject({
      method: "GET",
      url: "/pos/employees/roles",
      headers: { authorization: `Bearer ${tokens[SIRAJ]}` },
    });
    expect(noDevice.statusCode).toBe(400);
    const noSession = await app.inject({ method: "GET", url: "/pos/employees/roles", headers: deviceHeaders });
    expect(noSession.statusCode).toBe(401);
    const manager = await app.inject({
      method: "GET",
      url: "/pos/employees/roles",
      headers: { ...deviceHeaders, authorization: `Bearer ${tokens[KHALIL]}` },
    });
    expect(manager.statusCode).toBe(403);
    const res = await app.inject({
      method: "GET",
      url: "/pos/employees/roles",
      headers: { ...deviceHeaders, authorization: `Bearer ${tokens[SIRAJ]}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.roles).toEqual(["CASHIER", "MANAGER", "ADMIN"]);
    const allowed = (role: string) =>
      body.defaults[role].filter((p: { allowed: boolean }) => p.allowed).map((p: { permission: string }) => p.permission);
    expect(allowed("CASHIER")).not.toContain("refunds.full");
    expect(allowed("MANAGER")).toContain("refunds.full");
    expect(allowed("ADMIN")).toContain("employees.manage");
    // No employee data, no overrides.
    expect(JSON.stringify(body)).not.toMatch(/displayName|employeeId|override/i);
    const write = await app.inject({
      method: "PUT",
      url: "/pos/employees/roles",
      headers: { ...deviceHeaders, authorization: `Bearer ${tokens[SIRAJ]}` },
      payload: {},
    });
    expect(write.statusCode).toBe(401);
  });

  it("lists the organization's employees for an ADMIN, marking the acting employee", async () => {
    const res = await pos("GET", "");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.actorEmployeeId).toBe(SIRAJ);
    const ids = body.employees.map((e: { id: string }) => e.id);
    expect(ids).toEqual(expect.arrayContaining([SIRAJ, ADMIN2, KHALIL, ABIR]));
    expect(ids).not.toContain(OTHER_EMP);
    expect(JSON.stringify(body)).not.toMatch(/pinHash|pin_hash|\$argon|\$2[aby]\$/);
  });

  it("creates CASHIER and MANAGER employees, audited as employee_admin from this device, without device assignment", async () => {
    const res = await pos("POST", "", { displayName: "Sami 1f", role: "CASHIER", pin: "4826" });
    expect(res.statusCode).toBe(201);
    const created = res.json().employee as { id: string; role: string };
    expect(created.role).toBe("CASHIER");
    const [audit] = await auditRows("employee.created", created.id);
    expect(audit).toMatchObject({ actor_type: "employee_admin", actor_id: SIRAJ, device_id: DEV });
    expect(JSON.stringify(audit.metadata)).not.toContain("4826");
    const assignments = await sql`SELECT 1 FROM employee_device_assignments WHERE employee_id = ${created.id}::uuid`;
    expect(assignments).toHaveLength(0);
  });

  it("never creates or assigns ADMIN and never changes ADMIN accounts", async () => {
    const before = (await sql`SELECT count(*)::int AS n FROM employees WHERE org_id = ${ORG}::uuid`)[0].n;
    const createAdmin = await pos("POST", "", { displayName: "Boss (1f)", role: "ADMIN", pin: "4826" });
    expect(createAdmin.statusCode).toBe(403);
    expect(createAdmin.json().code).toBe("ADMIN_OWNER_ONLY");
    expect((await sql`SELECT count(*)::int AS n FROM employees WHERE org_id = ${ORG}::uuid`)[0].n).toBe(before);

    const promote = await pos("PATCH", `/${ABIR}`, { role: "ADMIN" });
    expect(promote.statusCode).toBe(403);
    expect((await statusOf(ABIR)).role).toBe("CASHIER");

    for (const [method, path, body] of [
      ["POST", `/${ADMIN2}/deactivate`, undefined],
      ["PATCH", `/${ADMIN2}`, { role: "MANAGER" }],
      ["POST", `/${ADMIN2}/reset-pin`, { pin: "4826" }],
      ["PUT", `/${ADMIN2}/permissions`, { overrides: [{ permission: "refunds.full", effect: "deny" }] }],
    ] as const) {
      const res = await pos(method, path, body as Record<string, unknown> | undefined);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("ADMIN_OWNER_ONLY");
    }
    expect(await statusOf(ADMIN2)).toMatchObject({ status: "active", role: "ADMIN" });
  });

  it("never changes the acting employee's own account", async () => {
    const res = await pos("POST", `/${SIRAJ}/deactivate`);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("SELF_MANAGEMENT_FORBIDDEN");
    expect((await statusOf(SIRAJ)).status).toBe("active");
  });

  it("renames and changes CASHIER/MANAGER roles", async () => {
    const res = await pos("PATCH", `/${ABIR}`, { displayName: "Abir B. 1f", role: "MANAGER" });
    expect(res.statusCode).toBe(200);
    expect(await statusOf(ABIR)).toMatchObject({ display_name: "Abir B. 1f", role: "MANAGER" });
    const back = await pos("PATCH", `/${ABIR}`, { role: "CASHIER" });
    expect(back.statusCode).toBe(200);
  });

  it("edits adjustable permissions; role-locked permissions cannot be granted", async () => {
    const res = await pos("PUT", `/${KHALIL}/permissions`, {
      overrides: [{ permission: "refunds.full", effect: "deny" }],
    });
    expect(res.statusCode).toBe(200);
    expect((await posSession(KHALIL)).json().permissions).not.toContain("refunds.full");
    const [audit] = await auditRows("employee.permission_override_changed", KHALIL);
    expect(audit).toMatchObject({ actor_type: "employee_admin", actor_id: SIRAJ, device_id: DEV });

    const escalate = await pos("PUT", `/${KHALIL}/permissions`, {
      overrides: [{ permission: "employees.manage", effect: "allow" }],
    });
    expect(escalate.statusCode).toBe(403);
    const reset = await pos("PUT", `/${KHALIL}/permissions`, { overrides: [] });
    expect(reset.statusCode).toBe(200);
    expect((await posSession(KHALIL)).json().permissions).toContain("refunds.full");
  });

  it("resets a PIN without storing it in the audit trail", async () => {
    const res = await pos("POST", `/${ABIR}/reset-pin`, { pin: "7351" });
    expect(res.statusCode).toBe(200);
    const rows = await auditRows("employee.pin_rotated", ABIR);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(rows)).not.toContain("7351");
  });

  it("deactivation revokes the employee's sessions; reactivation needs a fresh login", async () => {
    expect((await posSession(KHALIL)).statusCode).toBe(200);
    const off = await pos("POST", `/${KHALIL}/deactivate`);
    expect(off.statusCode).toBe(200);
    expect((await posSession(KHALIL)).statusCode).toBeGreaterThanOrEqual(401);
    const on = await pos("POST", `/${KHALIL}/reactivate`);
    expect(on.statusCode).toBe(200);
    expect((await statusOf(KHALIL)).status).toBe("active");
    expect((await posSession(KHALIL)).statusCode).toBeGreaterThanOrEqual(401);
  });

  it("isolates organizations", async () => {
    const res = await pos("GET", `/${OTHER_EMP}`);
    expect(res.statusCode).toBe(404);
    const change = await pos("POST", `/${OTHER_EMP}/deactivate`);
    expect(change.statusCode).toBe(404);
    expect((await statusOf(OTHER_EMP)).status).toBe("active");
  });

  it("stops working as soon as the ADMIN loses the role or is deactivated", async () => {
    await sql`UPDATE employees SET role = 'MANAGER' WHERE id = ${SIRAJ}::uuid`;
    expect((await pos("GET", "")).statusCode).toBe(403);
    await sql`UPDATE employees SET role = 'ADMIN' WHERE id = ${SIRAJ}::uuid`;
    expect((await pos("GET", "")).statusCode).toBe(200);
    await sql`UPDATE employees SET status = 'inactive' WHERE id = ${SIRAJ}::uuid`;
    expect((await pos("GET", "")).statusCode).toBeGreaterThanOrEqual(401);
  });
});
