import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bindDeviceRequest } from "../deviceBindService.js";
import { approvePortalDevice } from "../portalDeviceService.js";

/**
 * CLOUD.03B — portal device approval is all-or-nothing.
 *
 * Before the fix, a failure detected after the device row had been set active
 * (e.g. BUSINESS_CURRENCY_INVALID when the business setup is incomplete) was
 * RETURNED from the transaction callback, so the transaction committed: the
 * device stayed active, took a seat, got a licence event and no register code.
 *
 * Runs against a disposable PostgreSQL database (pgTestTarget.setup.ts). The
 * application code uses DATABASE_URL (may be the restricted caisty_app role);
 * fixtures use FIXTURE_DATABASE_URL when given. Each scenario has its own
 * synthetic organization; nothing is deleted (disposable database).
 * Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const RUN = randomUUID().slice(0, 8);

type Tenant = { org: string; cust: string; lic: string; key: string };

describe.skipIf(!LIVE)("CLOUD.03B device approval rollback", { timeout: 60_000 }, () => {
  let sql: ReturnType<typeof postgres>;
  let seq = 0;

  beforeAll(() => {
    sql = postgres(String(process.env.FIXTURE_DATABASE_URL || process.env.DATABASE_URL), {
      max: 2,
      onnotice: () => {},
    });
  });
  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  async function tenant(name: string, opts: { maxDevices: number; businessSetup: boolean }): Promise<Tenant> {
    const org = randomUUID();
    const cust = randomUUID();
    const lic = randomUUID();
    const key = `C03B-${RUN.slice(0, 4).toUpperCase()}-${name.toUpperCase()}-${++seq}`;
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${org}::uuid, ${`cloud03b ${name}`}, ${`cloud03b-${RUN}-${name}`})`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${cust}::uuid, ${org}::uuid, ${name}, ${`${name}-${RUN}@cloud03b.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${org}::uuid, ${cust}::uuid, 'sole_customer_claim')`;
    if (opts.businessSetup) await setUpBusiness(org, name);
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status, valid_from, valid_until)
      VALUES (${lic}, ${org}, ${cust}, ${key}, 'pro', ${opts.maxDevices}, 'active',
              NOW() - interval '1 day', NOW() + interval '365 days')`;
    return { org, cust, lic, key };
  }

  async function setUpBusiness(org: string, name: string) {
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${org}::uuid, ${name}, 'EUR', 'DE')`;
  }

  async function pendingDevice(t: Tenant, fingerprint: string): Promise<string> {
    const bound = await bindDeviceRequest({ licenseKey: t.key, deviceName: `Kasse ${fingerprint}`, fingerprint });
    expect(bound.kind).toBe("pending");
    return String((bound as { device: { id: string } }).device.id);
  }

  async function deviceRow(id: string) {
    const [row] = await sql`SELECT status, license_id, pending_license_id, approved_at, station_code
      FROM devices WHERE id = ${id}::uuid`;
    return row;
  }

  async function sideEffects(t: Tenant, deviceId: string) {
    const [r] = await sql`SELECT
      (SELECT COUNT(*)::int FROM devices WHERE license_id = ${t.lic} AND status = 'active') AS seats,
      (SELECT COUNT(*)::int FROM license_events WHERE type = 'device_approved' AND metadata->>'deviceId' = ${deviceId}) AS events,
      (SELECT COUNT(*)::int FROM org_station_counters WHERE org_id = ${t.org}::uuid) AS counters,
      (SELECT COUNT(*)::int FROM business_profiles WHERE org_id = ${t.org}::uuid AND currency_locked_at IS NOT NULL) AS locks`;
    return r;
  }

  it("successful approval creates a valid register (active, seat, K01, counter, event)", async () => {
    const t = await tenant("ok", { maxDevices: 3, businessSetup: true });
    const d1 = await pendingDevice(t, `ok-1-${RUN}`);
    const d2 = await pendingDevice(t, `ok-2-${RUN}`);

    const a1 = await approvePortalDevice(d1, { customerId: t.cust, orgId: t.org });
    const a2 = await approvePortalDevice(d2, { customerId: t.cust, orgId: t.org });
    expect(a1.ok && a2.ok).toBe(true);

    expect(await deviceRow(d1)).toMatchObject({ status: "active", license_id: t.lic, pending_license_id: null, station_code: "K01" });
    expect(await deviceRow(d2)).toMatchObject({ status: "active", license_id: t.lic, station_code: "K02" });
    expect((await deviceRow(d1)).approved_at).not.toBeNull();
    const [c] = await sql`SELECT last_assigned FROM org_station_counters WHERE org_id = ${t.org}::uuid`;
    expect(c.last_assigned).toBe(2);
    expect(await sideEffects(t, d1)).toMatchObject({ seats: 2, events: 1, locks: 1 });

    // Re-approving an active device stays idempotent.
    const again = await approvePortalDevice(d1, { customerId: t.cust, orgId: t.org });
    expect(again).toMatchObject({ ok: true, idempotent: true });
    expect(await deviceRow(d1)).toMatchObject({ station_code: "K01" });
  });

  it("failed approval (business setup incomplete) leaves the device, seats and records unchanged", async () => {
    const t = await tenant("fail", { maxDevices: 1, businessSetup: false });
    const d = await pendingDevice(t, `fail-1-${RUN}`);
    const before = await deviceRow(d);

    const res = await approvePortalDevice(d, { customerId: t.cust, orgId: t.org });
    expect(res).toMatchObject({ ok: false, code: "BUSINESS_CURRENCY_INVALID" });

    expect(await deviceRow(d)).toEqual(before);
    expect(before).toMatchObject({ status: "pending_approval", license_id: null, pending_license_id: t.lic, approved_at: null, station_code: null });
    expect(await sideEffects(t, d)).toEqual({ seats: 0, events: 0, counters: 0, locks: 0 });
  });

  it("after a failed approval the seat is still free: completing setup and approving yields K01", async () => {
    const t = await tenant("retry", { maxDevices: 1, businessSetup: false });
    const d = await pendingDevice(t, `retry-1-${RUN}`);
    expect((await approvePortalDevice(d, { customerId: t.cust, orgId: t.org })).ok).toBe(false);

    await setUpBusiness(t.org, "retry");
    const res = await approvePortalDevice(d, { customerId: t.cust, orgId: t.org });
    expect(res).toMatchObject({ ok: true, idempotent: false });
    expect(await deviceRow(d)).toMatchObject({ status: "active", license_id: t.lic, station_code: "K01" });
    expect(await sideEffects(t, d)).toMatchObject({ seats: 1, events: 1, counters: 1, locks: 1 });
  });

  it("concurrent approvals respect the seat limit (cap 1: exactly one register)", async () => {
    const t = await tenant("race", { maxDevices: 1, businessSetup: true });
    const d1 = await pendingDevice(t, `race-1-${RUN}`);
    const d2 = await pendingDevice(t, `race-2-${RUN}`);

    const results = await Promise.all([
      approvePortalDevice(d1, { customerId: t.cust, orgId: t.org }),
      approvePortalDevice(d2, { customerId: t.cust, orgId: t.org }),
    ]);
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ code: "DEVICE_LIMIT_REACHED" });

    const [r] = await sql`SELECT
      COUNT(*) FILTER (WHERE status = 'active')::int AS active,
      COUNT(*) FILTER (WHERE status = 'pending_approval' AND station_code IS NULL AND license_id IS NULL)::int AS pending,
      array_agg(station_code ORDER BY station_code) FILTER (WHERE station_code IS NOT NULL) AS codes
      FROM devices WHERE id IN (${d1}::uuid, ${d2}::uuid)`;
    expect(r).toMatchObject({ active: 1, pending: 1, codes: ["K01"] });
  });

  it("organization isolation: another tenant cannot approve the device", async () => {
    const a = await tenant("iso-a", { maxDevices: 1, businessSetup: true });
    const b = await tenant("iso-b", { maxDevices: 1, businessSetup: true });
    const d = await pendingDevice(a, `iso-1-${RUN}`);
    const before = await deviceRow(d);
    const res = await approvePortalDevice(d, { customerId: b.cust, orgId: b.org });
    expect(res.ok).toBe(false);
    expect(await deviceRow(d)).toEqual(before);
  });
});
