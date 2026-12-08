// PORTAL.AUDIT.1 — authorization, organization isolation and output allowlist
// for the read-only Security Activity API.
import Fastify from "fastify";
import { drizzle } from "drizzle-orm/postgres-js";
import { describe, expect, it, vi } from "vitest";

import {
  SECURITY_ACTIVITY_MAX_LIMIT,
  parseSecurityActivityQuery,
  securityActivityListQuery,
  toSecurityActivityItem,
  type SecurityActivityFilters,
  type SecurityActivityRow,
  type SecurityActivityStore,
} from "../../lib/security/portalSecurityActivity.js";
import { registerPortalSecurityActivityRoutes } from "../portal-security-activity.js";

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EMP_A = "11111111-1111-4111-8111-111111111111";
const DEV_A = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";

type StoredEvent = SecurityActivityRow & {
  orgId: string;
  sessionId: string | null;
  requestId: string | null;
  dedupeKey: string | null;
  metadata: Record<string, unknown>;
};

function event(orgId: string, i: number, extra: Partial<StoredEvent> = {}): StoredEvent {
  return {
    id: `${orgId.slice(0, 8)}-0000-4000-8000-${String(i).padStart(12, "0")}`,
    orgId,
    eventType: "LOGIN_SUCCESS",
    createdAt: new Date(Date.UTC(2026, 11, 8, 10, i)),
    reasonCode: null,
    revocationReason: null,
    employeeId: EMP_A,
    employeeName: orgId === ORG_A ? "Anna" : "Foreign",
    employeeRole: "CASHIER",
    deviceId: DEV_A,
    stationName: orgId === ORG_A ? "Kasse 1" : "Foreign station",
    stationCode: orgId === ORG_A ? "K19" : "X01",
    sessionId: SESSION,
    requestId: "req-secret-1",
    dedupeKey: "dedupe-secret",
    metadata: { replacedSessionId: SESSION },
    ...extra,
  };
}

/** Fake store applying the same org scoping and filters as the SQL. */
function fakeStore(events: StoredEvent[]) {
  const seenOrgs: string[] = [];
  const match = (orgId: string, f: SecurityActivityFilters) =>
    events.filter(
      (e) =>
        e.orgId === orgId &&
        (!f.eventType || e.eventType === f.eventType) &&
        (!f.employeeId || e.employeeId === f.employeeId) &&
        (!f.deviceId || e.deviceId === f.deviceId) &&
        (!f.from || e.createdAt >= f.from) &&
        (!f.to || e.createdAt <= f.to),
    );
  const store: SecurityActivityStore = {
    async list(orgId, f) {
      seenOrgs.push(orgId);
      return match(orgId, f)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(f.offset, f.offset + f.limit);
    },
    async count(orgId, f) {
      return match(orgId, f).length;
    },
    async filterOptions(orgId) {
      seenOrgs.push(orgId);
      return { employees: [], stations: [], eventTypes: [] };
    },
  };
  return { store, seenOrgs };
}

type OwnerResult = Awaited<
  ReturnType<NonNullable<Parameters<typeof registerPortalSecurityActivityRoutes>[1]>["requireMerchantOwner"] & {}>
>;

function owner(orgId: string) {
  return vi.fn(async () =>
    ({
      ok: true,
      actor: { customerId: "c-1", orgId, ownerRole: "organization_owner" },
    }) as unknown as OwnerResult,
  );
}

async function build(store: SecurityActivityStore, requireMerchantOwner = owner(ORG_A)) {
  const app = Fastify({ logger: false });
  await registerPortalSecurityActivityRoutes(app, { store, requireMerchantOwner });
  return app;
}

describe("PORTAL.AUDIT.1 authorization", () => {
  it.each([
    [401, "TOKEN_MISSING"],
    [403, "NOT_ORG_OWNER"],
    [503, "OWNERSHIP_UNAVAILABLE"],
  ] as const)("passes owner-auth failure %s through and never queries", async (statusCode, code) => {
    const { store, seenOrgs } = fakeStore([event(ORG_A, 1)]);
    const deny = vi.fn(async () => ({ ok: false, statusCode, code, message: "denied" }) as unknown as OwnerResult);
    const app = await build(store, deny);
    for (const url of ["/portal/security-activity", "/portal/security-activity/filters"]) {
      const res = await app.inject({ url });
      expect(res.statusCode).toBe(statusCode);
      expect(res.json()).toMatchObject({ ok: false, code });
    }
    expect(seenOrgs).toEqual([]);
    await app.close();
  });
});

describe("PORTAL.AUDIT.1 organization isolation", () => {
  it("returns only the owner's organization, whatever the request says", async () => {
    const { store, seenOrgs } = fakeStore([event(ORG_A, 1), event(ORG_B, 2), event(ORG_B, 3)]);
    const app = await build(store);
    const res = await app.inject({ url: "/portal/security-activity" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items).toHaveLength(1);
    expect(body.pagination.total).toBe(1);
    expect(JSON.stringify(body)).not.toContain("Foreign");
    expect(seenOrgs).toEqual([ORG_A]);

    const forged = await app.inject({ url: `/portal/security-activity?orgId=${ORG_B}` });
    expect(forged.statusCode).toBe(400);
    await app.inject({ url: "/portal/security-activity/filters" });
    expect(seenOrgs).toEqual([ORG_A, ORG_A]);
    await app.close();
  });

  it("scopes the SQL to the org and joins employees/devices only within it", () => {
    const parsed = parseSecurityActivityQuery({});
    if (!parsed.ok) throw new Error("parse");
    const stub = drizzle({ options: { parsers: {}, serializers: {} } } as never);
    const q = securityActivityListQuery(stub, ORG_A, parsed.filters).toSQL();
    const sql = q.sql.toLowerCase();
    expect(sql).toContain('"employee_auth_events"."org_id" = $');
    expect(q.params).toContain(ORG_A);
    expect(sql).toContain('"employees"."org_id" = "employee_auth_events"."org_id"');
    expect(sql).toContain('"devices"."org_id" = "employee_auth_events"."org_id"');
    expect(sql).not.toMatch(/session_id|request_id|dedupe_key|metadata|license|pin/);
  });
});

describe("PORTAL.AUDIT.1 output allowlist", () => {
  it("never returns session ids, request ids, dedupe keys or metadata", async () => {
    const { store } = fakeStore([
      event(ORG_A, 1, { eventType: "SESSION_REVOKED", revocationReason: "pin_reset" }),
      event(ORG_A, 2, { eventType: "LOGIN_FAILED", reasonCode: "Invalid PIN 1234" }),
    ]);
    const app = await build(store);
    const res = await app.inject({ url: "/portal/security-activity" });
    const text = res.body;
    for (const secret of [SESSION, "req-secret-1", "dedupe-secret", "replacedSessionId", "1234"]) {
      expect(text).not.toContain(secret);
    }
    const [failed, revoked] = res.json().items;
    expect(Object.keys(revoked).sort()).toEqual(
      ["employee", "eventType", "id", "occurredAt", "reasonCode", "result", "station"].sort(),
    );
    expect(revoked).toMatchObject({
      result: "ended",
      reasonCode: "pin_reset",
      employee: { id: EMP_A, displayName: "Anna", role: "CASHIER" },
      station: { id: DEV_A, name: "Kasse 1", stationCode: "K19" },
    });
    expect(failed).toMatchObject({ result: "failed", reasonCode: null });
    await app.close();
  });

  it("maps every event type to a result and drops unknown types", () => {
    const base = event(ORG_A, 1);
    const results = Object.fromEntries(
      [
        "LOGIN_SUCCESS",
        "LOGIN_FAILED",
        "LOGIN_THROTTLED",
        "UNLOCK_SUCCESS",
        "UNLOCK_FAILED",
        "LOGOUT",
        "SESSION_REVOKED",
        "SESSION_EXPIRED",
      ].map((t) => [t, toSecurityActivityItem({ ...base, eventType: t })?.result]),
    );
    expect(results).toEqual({
      LOGIN_SUCCESS: "success",
      LOGIN_FAILED: "failed",
      LOGIN_THROTTLED: "blocked",
      UNLOCK_SUCCESS: "success",
      UNLOCK_FAILED: "failed",
      LOGOUT: "success",
      SESSION_REVOKED: "ended",
      SESSION_EXPIRED: "ended",
    });
    expect(toSecurityActivityItem({ ...base, eventType: "SOMETHING_ELSE" })).toBeNull();
    expect(toSecurityActivityItem({ ...base, employeeId: null, deviceId: null })).toMatchObject({
      employee: null,
      station: null,
    });
  });
});

describe("PORTAL.AUDIT.1 filters and pagination", () => {
  it("validates filters strictly", () => {
    expect(parseSecurityActivityQuery({ employeeId: "x" })).toMatchObject({ ok: false, field: "employeeId" });
    expect(parseSecurityActivityQuery({ deviceId: "1; drop" })).toMatchObject({ ok: false, field: "deviceId" });
    expect(parseSecurityActivityQuery({ eventType: "PIN" })).toMatchObject({ ok: false, field: "eventType" });
    expect(parseSecurityActivityQuery({ from: "nope" })).toMatchObject({ ok: false, field: "from" });
    expect(
      parseSecurityActivityQuery({ from: "2026-12-09T00:00:00Z", to: "2026-12-08T00:00:00Z" }),
    ).toMatchObject({ ok: false, field: "to" });
    expect(parseSecurityActivityQuery({ org_id: ORG_B })).toMatchObject({ ok: false, field: "orgId" });
    const ok = parseSecurityActivityQuery({ limit: "5000", page: "3" });
    expect(ok).toMatchObject({ ok: true, filters: { limit: SECURITY_ACTIVITY_MAX_LIMIT, offset: 200 } });
  });

  it("applies event, employee, station and date filters and paginates", async () => {
    const events = Array.from({ length: 30 }, (_, i) =>
      event(ORG_A, i, i % 3 === 0 ? { eventType: "LOGIN_FAILED" } : {}),
    );
    const { store } = fakeStore(events);
    const app = await build(store);

    const failed = await app.inject({ url: "/portal/security-activity?eventType=LOGIN_FAILED" });
    expect(failed.json().pagination.total).toBe(10);

    const page2 = await app.inject({ url: "/portal/security-activity?limit=25&page=2" });
    expect(page2.json()).toMatchObject({
      pagination: { total: 30, page: 2, totalPages: 2, limit: 25, offset: 25 },
    });
    expect(page2.json().items).toHaveLength(5);

    const ranged = await app.inject({
      url: `/portal/security-activity?from=${encodeURIComponent("2026-12-08T10:10:00Z")}&to=${encodeURIComponent("2026-12-08T10:19:59Z")}&employeeId=${EMP_A}&deviceId=${DEV_A}`,
    });
    expect(ranged.json().pagination.total).toBe(10);

    const bad = await app.inject({ url: "/portal/security-activity?eventType=nope" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ ok: false, code: "INVALID_FILTER", field: "eventType" });
    await app.close();
  });
});
