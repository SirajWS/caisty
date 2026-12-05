import { randomUUID } from "node:crypto";

import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { authorizeEmployeeSession } from "../../lib/employees/employeeAuthMiddleware.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
} from "../../lib/employees/employeeSessionStore.js";
import { signEmployeeSessionToken } from "../../lib/employees/employeeSessionToken.js";
import { signPortalToken } from "../../lib/portalJwt.js";
import { computeOrderCancelProof, orderCancelProofMessage } from "../../posSync/orderCancelAuthorization.js";
import { PosSyncService } from "../../posSync/PosSyncService.js";
import { validateSyncBatchRequest } from "../../posSync/validateSyncBatch.js";
import { registerPortalEmployeeRoutes } from "../portal-employees.js";
import { registerPosEmployeeRoutes } from "../pos-employees.js";

/**
 * EMP.PORTAL.2 — merchant owner edits employee permissions while employees are
 * logged in; the POS session endpoint, Cloud cancellation authorization and the
 * session authorization used by the refund route follow immediately. Live
 * PostgreSQL, isolated organizations removed afterwards. Host vitest skips this
 * file unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "e9020001-aaaa-4aa1-8a01-0000000e9021";
const CUST = "e9020002-aaaa-4aa1-8a01-0000000e9022";
const LIC = "e9020003-aaaa-4aa1-8a01-0000000e9023";
const DEV = "e9020004-aaaa-4aa1-8a01-0000000e9024";
const ABIR = "e9020005-aaaa-4aa1-8a01-0000000e9025";
const KHALIL = "e9020006-aaaa-4aa1-8a01-0000000e9026";
const ABIR_SID = "e9020007-aaaa-4aa1-8a01-0000000e9027";
const KHALIL_SID = "e9020008-aaaa-4aa1-8a01-0000000e9028";
const OTHER_ORG = "e902000b-aaaa-4aa1-8a01-0000000e902b";
const OTHER_CUST = "e902000c-aaaa-4aa1-8a01-0000000e902c";
const LICENSE_KEY = "CSTY-EMP-PORTAL2-ISO";

describe.skipIf(!LIVE)("EMP.PORTAL.2 live permission editor", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  const service = new PosSyncService();
  const authDeps = createEmployeeAuthMiddlewareDeps(assertDeviceAlreadyAuthenticated);
  const auth = { orgId: ORG, customerId: CUST, deviceId: DEV, licenseId: LIC };
  const tokens: Record<string, string> = {};
  const ownerToken = signPortalToken({ orgId: ORG, customerId: CUST });
  const otherOwnerToken = signPortalToken({ orgId: OTHER_ORG, customerId: OTHER_CUST });
  const soldAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  let merchantBefore: unknown;

  const merchantCounts = async () =>
    (
      await sql`SELECT
        (SELECT count(*)::int FROM employee_permission_overrides WHERE org_id = ${MERCHANT_ORG}::uuid) AS overrides,
        (SELECT count(*)::int FROM employee_management_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS events,
        (SELECT count(*)::int FROM pos_orders WHERE org_id = ${MERCHANT_ORG}::uuid) AS orders`
    )[0];

  async function cleanup() {
    for (const orgId of [ORG, OTHER_ORG]) {
      await sql`DELETE FROM employee_management_events WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM license_events WHERE org_id = ${orgId}`;
      await sql`DELETE FROM pos_sync_events WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_sync_batches WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_order_lines WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_orders WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_permission_overrides WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_sessions WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employee_device_assignments WHERE org_id = ${orgId}::uuid`;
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

  const portal = (method: "GET" | "PUT", employeeId: string, body?: unknown, token = ownerToken) =>
    app.inject({
      method,
      url: `/portal/employees/${employeeId}${method === "PUT" ? "/permissions" : ""}`,
      headers: { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });

  const setOverrides = (employeeId: string, overrides: unknown[]) =>
    portal("PUT", employeeId, { overrides });

  const posSession = (employeeId: string) =>
    app.inject({
      method: "GET",
      url: `/pos/employees/session?deviceId=${DEV}&licenseKey=${LICENSE_KEY}`,
      headers: { authorization: `Bearer ${tokens[employeeId]}` },
    });

  /** Exactly what the refund route does before executing a refund. */
  const refundRoutePermissions = async (employeeId: string) => {
    const res = await authorizeEmployeeSession(
      { bearerToken: tokens[employeeId], deviceOrgId: ORG, deviceId: DEV },
      authDeps,
    );
    return res.ok ? res.context.permissions : null;
  };

  async function cancelAs(employeeId: string, sessionId: string) {
    const localOrderId = `emp-portal2-${randomUUID()}`;
    const eventId = randomUUID();
    const send = async (payload: Record<string, unknown>) => {
      const parsed = validateSyncBatchRequest({
        deviceId: DEV,
        licenseKey: LICENSE_KEY,
        batch: { batchId: randomUUID(), sentAt: new Date().toISOString() },
        events: [{ eventId, type: "order", payload }],
      });
      if (!parsed.ok) throw new Error(parsed.error.message);
      return service.processBatch(parsed.request, auth);
    };
    const base = { localOrderId, platform: "thunder", status: "new", paymentStatus: "pending", totalCents: 5000, currency: "TND", soldAt };
    await send(base);
    const cancelledAt = new Date(Date.now() - 60 * 1000).toISOString();
    const tokenHash = (await sql`SELECT token_hash FROM employee_sessions WHERE id = ${sessionId}::uuid`)[0].token_hash;
    const res = await send({
      ...base,
      status: "cancelled",
      cancellation: {
        sessionId,
        cancelledAt,
        proof: computeOrderCancelProof(tokenHash, orderCancelProofMessage({ sessionId, localOrderId, cancelledAt })),
      },
    });
    void employeeId;
    return res.counts.accepted ? "accepted" : `failed:${res.failed[0]?.code}`;
  }

  const auditChanges = async (employeeId: string) =>
    sql<{ changes: unknown }[]>`
      SELECT metadata->'changes' AS changes FROM employee_management_events
      WHERE org_id = ${ORG}::uuid AND target_employee_id = ${employeeId}::uuid
        AND action = 'employee.permission_override_changed'
      ORDER BY created_at`;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    await cleanup();
    merchantBefore = await merchantCounts();
    for (const [orgId, custId, slug] of [[ORG, CUST, "emp-portal2-iso"], [OTHER_ORG, OTHER_CUST, "emp-portal2-other"]]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
      await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${orgId}::uuid, ${custId}::uuid, 'sole_customer_claim')`;
      await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${orgId}::uuid, ${slug}, 'TND', 'TN')`;
    }
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, ${LICENSE_KEY}, 'pro', 2, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'P2', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${ABIR}::uuid, ${ORG}::uuid, 'Abir (p2)', 'CASHIER', 'active'),
             (${KHALIL}::uuid, ${ORG}::uuid, 'Khalil (p2)', 'MANAGER', 'active')`;
    for (const [employeeId, sid] of [[ABIR, ABIR_SID], [KHALIL, KHALIL_SID]]) {
      await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${ORG}::uuid, ${employeeId}::uuid, ${DEV}::uuid)`;
      const signed = signEmployeeSessionToken({ sessionId: sid, orgId: ORG, employeeId, deviceId: DEV });
      tokens[employeeId] = signed.token;
      await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
        VALUES (${sid}::uuid, ${ORG}::uuid, ${employeeId}::uuid, ${DEV}::uuid, NOW() - interval '1 minute', ${signed.expiresAt}, ${signed.tokenHash})`;
    }
    app = Fastify();
    await registerPortalEmployeeRoutes(app);
    await registerPosEmployeeRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanup();
    expect(await merchantCounts()).toEqual(merchantBefore);
    await sql.end();
  });

  it("returns role defaults, overrides, effective state and eligibility from the registry", async () => {
    const res = await portal("GET", ABIR);
    expect(res.statusCode).toBe(200);
    const perms = res.json().permissions as { permission: string; roleDefault: boolean; override: string | null; effective: boolean; overridable: boolean }[];
    const byName = Object.fromEntries(perms.map((p) => [p.permission, p]));
    expect(byName["receipts.reprint"]).toMatchObject({ roleDefault: true, override: null, effective: true, overridable: true });
    expect(byName["refunds.partial"]).toMatchObject({ roleDefault: false, effective: false, overridable: true });
    expect(byName["employees.manage"]).toMatchObject({ overridable: false, effective: false });
    expect(perms.filter((p) => p.overridable)).toHaveLength(8);
  });

  it("grant while logged in: POS session, cancellation and refund authorization follow immediately", async () => {
    expect((await posSession(ABIR)).json().permissions).not.toContain("orders.cancel_unpaid");
    expect(await cancelAs(ABIR, ABIR_SID)).toBe("failed:CANCEL_NOT_AUTHORIZED");

    const res = await setOverrides(ABIR, [
      { permission: "orders.cancel_unpaid", effect: "allow" },
      { permission: "refunds.partial", effect: "allow" },
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json().permissions.find((p: { permission: string }) => p.permission === "refunds.partial").effective).toBe(true);

    const session = (await posSession(ABIR)).json();
    expect(session.ok).toBe(true);
    expect(session.permissions).toEqual(expect.arrayContaining(["orders.cancel_unpaid", "refunds.partial"]));
    expect(await refundRoutePermissions(ABIR)).toContain("refunds.partial");
    expect(await cancelAs(ABIR, ABIR_SID)).toBe("accepted");
    expect((await auditChanges(ABIR)).at(-1)?.changes).toEqual([
      { permission: "orders.cancel_unpaid", from: "default", to: "allow" },
      { permission: "refunds.partial", from: "default", to: "allow" },
    ]);
  });

  it("revoke while logged in: a role default denied by override is refused immediately", async () => {
    expect(await cancelAs(KHALIL, KHALIL_SID)).toBe("accepted");
    const res = await setOverrides(KHALIL, [
      { permission: "orders.cancel_unpaid", effect: "deny" },
      { permission: "refunds.full", effect: "deny" },
    ]);
    expect(res.statusCode).toBe(200);
    const session = (await posSession(KHALIL)).json();
    expect(session.permissions).not.toContain("orders.cancel_unpaid");
    expect(session.permissions).not.toContain("refunds.full");
    expect(session.permissions).toContain("refunds.partial");
    expect(await refundRoutePermissions(KHALIL)).not.toContain("refunds.full");
    expect(await cancelAs(KHALIL, KHALIL_SID)).toBe("failed:CANCEL_NOT_AUTHORIZED");
  });

  it("reset to role defaults removes every override and is audited exactly", async () => {
    const res = await setOverrides(ABIR, []);
    expect(res.statusCode).toBe(200);
    expect((await sql`SELECT count(*)::int AS n FROM employee_permission_overrides WHERE employee_id = ${ABIR}::uuid`)[0].n).toBe(0);
    expect((await posSession(ABIR)).json().permissions).not.toContain("orders.cancel_unpaid");
    expect((await auditChanges(ABIR)).at(-1)?.changes).toEqual([
      { permission: "orders.cancel_unpaid", from: "allow", to: "default" },
      { permission: "refunds.partial", from: "allow", to: "default" },
    ]);
  });

  it("an unchanged save writes no audit record", async () => {
    const before = (await auditChanges(KHALIL)).length;
    const res = await setOverrides(KHALIL, [
      { permission: "refunds.full", effect: "deny" },
      { permission: "orders.cancel_unpaid", effect: "deny" },
    ]);
    expect(res.statusCode).toBe(200);
    expect((await auditChanges(KHALIL)).length).toBe(before);
  });

  it("rejects duplicates and role-locked grants without changing anything", async () => {
    const before = await sql`SELECT permission, effect FROM employee_permission_overrides WHERE employee_id = ${KHALIL}::uuid ORDER BY permission`;
    const auditBefore = (await auditChanges(KHALIL)).length;

    const dup = await setOverrides(KHALIL, [
      { permission: "refunds.full", effect: "allow" },
      { permission: "refunds.full", effect: "deny" },
    ]);
    expect(dup.statusCode).toBe(400);
    expect(dup.json().code).toBe("DUPLICATE_PERMISSION");

    const admin = await setOverrides(ABIR, [{ permission: "employees.manage", effect: "allow" }]);
    expect(admin.statusCode).toBe(403);
    expect(admin.json().code).toBe("NOT_OVERRIDABLE");

    expect(await sql`SELECT permission, effect FROM employee_permission_overrides WHERE employee_id = ${KHALIL}::uuid ORDER BY permission`).toEqual(before);
    expect((await auditChanges(KHALIL)).length).toBe(auditBefore);
  });

  it("rejects another organization's owner", async () => {
    expect((await portal("GET", ABIR, undefined, otherOwnerToken)).statusCode).toBe(404);
    const res = await setOverrides(ABIR, []).then(() =>
      portal("PUT", ABIR, { overrides: [{ permission: "refunds.full", effect: "allow" }] }, otherOwnerToken),
    );
    expect(res.statusCode).toBe(404);
    expect((await sql`SELECT count(*)::int AS n FROM employee_permission_overrides WHERE employee_id = ${ABIR}::uuid`)[0].n).toBe(0);
  });

  it("a deactivated employee's session is rejected by Cloud", async () => {
    await sql`UPDATE employees SET status = 'inactive' WHERE id = ${ABIR}::uuid`;
    const res = await posSession(ABIR);
    expect(res.json().ok).toBe(false);
    expect([401, 403]).toContain(res.statusCode);
    expect(await refundRoutePermissions(ABIR)).toBeNull();
  });
});
