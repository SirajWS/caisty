import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { WebhookProcessor } from "../../billing/WebhookProcessor.js";
import { verifyLicenseForPos } from "../../services/licensingService.js";
import { bindDeviceRequest } from "../deviceBindService.js";
import { authenticateDeviceHeartbeat, authenticatePosDevice } from "../posDeviceAuth.js";
import { approvePortalDevice, blockPortalDevice, releasePortalDevice } from "../portalDeviceService.js";

/**
 * CLOUD.01D.1 — Trial → paid licence transition (R1).
 *
 * Drives the live code paths end to end against a disposable PostgreSQL database
 * (guarded by pgTestTarget.setup.ts): trial licence → /devices/bind service →
 * portal approval → simulated PayPal webhook (WebhookProcessor, no provider call)
 * → ensurePaidLicenseAfterSuccessfulPayment → POS verify / device auth / re-bind.
 *
 * Every scenario uses its own synthetic organization (slug prefix "cloud01d1-");
 * nothing is deleted afterwards because the target database is disposable.
 *
 * Tests named "CURRENT:" pin today's behaviour of the confirmed R1 defect. Tests
 * declared with it.fails state the expected customer behaviour; they fail today
 * (so the suite stays green) and must be converted to plain it() by the fix.
 * Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const RUN = randomUUID().slice(0, 8);

type Plan = "starter" | "pro" | "business";
type Tenant = { org: string; cust: string; trialLic: string; trialKey: string };

describe.skipIf(!LIVE)("CLOUD.01D.1 trial → paid licence transition", () => {
  let sql: ReturnType<typeof postgres>;
  const webhooks = new WebhookProcessor();
  let seq = 0;

  const key = (tag: string) => `C01D-${RUN.slice(0, 4).toUpperCase()}-${tag}-${++seq}`;

  async function tenant(name: string, trial: { validDays?: number; status?: string } = {}): Promise<Tenant> {
    const org = randomUUID();
    const cust = randomUUID();
    const trialLic = randomUUID();
    const trialKey = key("TRIAL");
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${org}::uuid, ${`cloud01d1 ${name}`}, ${`cloud01d1-${RUN}-${name}`})`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${cust}::uuid, ${org}::uuid, ${name}, ${`${name}-${RUN}@cloud01d1.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO organization_owners (org_id, customer_id, source) VALUES (${org}::uuid, ${cust}::uuid, 'sole_customer_claim')`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country) VALUES (${org}::uuid, ${name}, 'EUR', 'DE')`;
    // Same shape as routes/portal-trial-license.ts: plan trial, 1 seat, no subscription.
    const days = trial.validDays ?? 30;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status, valid_from, valid_until)
      VALUES (${trialLic}, ${org}, ${cust}::uuid, ${trialKey}, 'trial', 1, ${trial.status ?? "active"},
              NOW() - interval '1 day', NOW() + make_interval(days => ${days}))`;
    return { org, cust, trialLic, trialKey };
  }

  async function activeDevice(t: Tenant, fingerprint: string, name = "Kasse") {
    const bound = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: name, fingerprint });
    expect(bound.kind).toBe("pending");
    const deviceId = String((bound as { device: { id: string } }).device.id);
    const approved = await approvePortalDevice(deviceId, { customerId: t.cust, orgId: t.org });
    expect(approved.ok).toBe(true);
    return deviceId;
  }

  async function history(t: Tenant, deviceId: string) {
    const emp = randomUUID();
    await sql`INSERT INTO employees (id, org_id, display_name, role, status) VALUES (${emp}::uuid, ${t.org}::uuid, 'Cashier', 'CASHIER', 'active')`;
    await sql`INSERT INTO employee_device_assignments (org_id, employee_id, device_id) VALUES (${t.org}::uuid, ${emp}::uuid, ${deviceId}::uuid)`;
    await sql`INSERT INTO pos_orders (org_id, device_id, local_order_id, total_cents, currency, sold_at)
      VALUES (${t.org}::uuid, ${deviceId}::uuid, ${`o-${RUN}-${deviceId.slice(0, 8)}`}, 1190, 'EUR', NOW() - interval '1 hour')`;
    await sql`INSERT INTO pos_receipts (org_id, device_id, local_receipt_id, net_cents, tax_cents, gross_cents, currency, sold_at)
      VALUES (${t.org}::uuid, ${deviceId}::uuid, ${`r-${RUN}-${deviceId.slice(0, 8)}`}, 1000, 190, 1190, 'EUR', NOW() - interval '1 hour')`;
  }

  async function pay(t: Tenant, plan: Plan, opts: { eventType?: string } = {}) {
    const sub = randomUUID();
    const inv = randomUUID();
    await sql`INSERT INTO subscriptions (id, org_id, customer_id, plan, status, price_cents, currency, current_period_end)
      VALUES (${sub}::uuid, ${t.org}::uuid, ${t.cust}::uuid, ${plan}, 'pending', 1499, 'EUR', NOW() + interval '1 month')`;
    await sql`INSERT INTO invoices (id, org_id, customer_id, subscription_id, number, amount_cents, currency, status, provider_env)
      VALUES (${inv}::uuid, ${t.org}::uuid, ${t.cust}::uuid, ${sub}::uuid, ${`SIM-${RUN}-${++seq}`}, 1499, 'EUR', 'open', 'test')`;
    const event = { resource: { id: `SIM-ORDER-${inv.slice(0, 8)}`, custom_id: inv } };
    return { sub, inv, event, run: () => webhooks.processPayPalEvent(opts.eventType ?? "PAYMENT.SALE.COMPLETED", event) };
  }

  async function snapshot(t: Tenant) {
    return {
      org: (await sql`SELECT id::text FROM orgs WHERE id = ${t.org}::uuid`)[0],
      licenses: await sql`SELECT id, plan, status, max_devices, subscription_id IS NOT NULL AS has_sub FROM licenses WHERE org_id = ${t.org} ORDER BY created_at`,
      devices: await sql`SELECT id::text, name, station_code, status, license_id, pending_license_id, fingerprint FROM devices WHERE org_id = ${t.org}::uuid ORDER BY created_at`,
      assignments: await sql`SELECT employee_id::text, device_id::text FROM employee_device_assignments WHERE org_id = ${t.org}::uuid`,
      orders: Number((await sql`SELECT count(*)::int AS n FROM pos_orders WHERE org_id = ${t.org}::uuid`)[0].n),
      receipts: Number((await sql`SELECT count(*)::int AS n FROM pos_receipts WHERE org_id = ${t.org}::uuid`)[0].n),
    };
  }

  const paidLicense = async (t: Tenant) =>
    (await sql`SELECT id, key, plan, max_devices, status FROM licenses WHERE org_id = ${t.org} AND plan <> 'trial' AND status = 'active'`)[0] as
      | { id: string; key: string; plan: string; max_devices: number; status: string }
      | undefined;

  const seatsUsed = async (licenseId: string) =>
    Number((await sql`SELECT count(*)::int AS n FROM devices WHERE license_id = ${licenseId} AND status IN ('active','blocked') AND archived_at IS NULL`)[0].n);

  beforeAll(() => {
    sql = postgres(process.env.DATABASE_URL || "", { max: 4 });
  });
  afterAll(async () => {
    await sql.end();
  });

  /** Scenarios 1–4: one approved register, then Starter / Pro / Business. */
  for (const [no, label, plan, seats] of [
    [1, "web", "starter", 1],
    [2, "desktop", "starter", 1],
    [3, "web", "pro", 3],
    [4, "web", "business", 5],
  ] as const) {
    describe(`S${no} trial with one approved ${label} register → ${plan}`, () => {
      let t: Tenant;
      let deviceId: string;
      let before: Awaited<ReturnType<typeof snapshot>>;
      let after: Awaited<ReturnType<typeof snapshot>>;

      beforeAll(async () => {
        t = await tenant(`s${no}-${plan}`);
        deviceId = await activeDevice(t, `dev_cloud01d1_${label}_${no}_${RUN}`);
        await history(t, deviceId);
        before = await snapshot(t);
        const p = await pay(t, plan);
        const res = await p.run();
        expect(res.success).toBe(true);
        after = await snapshot(t);
      });

      it("creates a new active paid licence with the plan seat cap and revokes the trial", async () => {
        const paid = await paidLicense(t);
        expect(paid?.plan).toBe(plan);
        expect(paid?.max_devices).toBe(seats);
        expect(after.licenses.find((l) => l.id === t.trialLic)?.status).toBe("revoked");
        expect(paid?.id).not.toBe(t.trialLic);
      });

      it("keeps organization, device identity, station, name, approval, assignments, orders and receipts", () => {
        expect(after.org).toEqual(before.org);
        expect(after.devices).toEqual(before.devices);
        expect(after.assignments).toEqual(before.assignments);
        expect(after.orders).toBe(before.orders);
        expect(after.receipts).toBe(before.receipts);
      });

      it("CURRENT: the register stays bound to the revoked trial licence; the paid licence has 0 seats used", async () => {
        const paid = (await paidLicense(t))!;
        expect(after.devices[0].license_id).toBe(t.trialLic);
        expect(await seatsUsed(paid.id)).toBe(0);
      });

      it("CURRENT: the existing identity (trial key + device) is locked out after payment", async () => {
        const verify = await verifyLicenseForPos({ licenseKey: t.trialKey, deviceId } as never);
        expect(verify.ok).toBe(false);
        expect((verify as { errorCode?: string }).errorCode).toBe("BLOCKED");
        const auth = await authenticatePosDevice({ deviceId, licenseKey: t.trialKey });
        expect(auth).toMatchObject({ ok: false, error: "invalid_license", statusCode: 403 });
        const beat = await authenticateDeviceHeartbeat(deviceId, t.trialKey);
        expect(beat.ok).toBe(false);
      });

      it("CURRENT: the paid key with the existing device is refused (device bound to another licence)", async () => {
        const paid = (await paidLicense(t))!;
        const auth = await authenticatePosDevice({ deviceId, licenseKey: paid.key });
        expect(auth.ok).toBe(false);
        expect((auth as { statusCode: number }).statusCode).toBe(403);
      });

      it("CURRENT: re-binding the same fingerprint with the paid key answers device_license_mismatch", async () => {
        const paid = (await paidLicense(t))!;
        const res = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: before.devices[0].fingerprint });
        expect(res).toMatchObject({ kind: "error", httpStatus: 403, reason: "device_license_mismatch" });
        expect((await snapshot(t)).devices).toEqual(before.devices);
      });

      it.fails("EXPECTED: the same register keeps working with the paid licence without manual steps", async () => {
        const paid = (await paidLicense(t))!;
        const auth = await authenticatePosDevice({ deviceId, licenseKey: paid.key });
        expect(auth.ok).toBe(true);
        expect(await seatsUsed(paid.id)).toBe(1);
      });
    });
  }

  it("S5 trial without devices → paid: new key binds normally (pending, then approvable)", async () => {
    const t = await tenant("s5-nodevice");
    const p = await pay(t, "starter");
    expect((await p.run()).success).toBe(true);
    const paid = (await paidLicense(t))!;
    expect(paid.plan).toBe("starter");
    const bound = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: `dev_cloud01d1_s5_${RUN}` });
    expect(bound.kind).toBe("pending");
    const id = String((bound as { device: { id: string } }).device.id);
    expect((await approvePortalDevice(id, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    expect(await seatsUsed(paid.id)).toBe(1);
  });

  it("S6 trial with a pending device → paid: the request still targets the revoked trial and cannot be approved", async () => {
    const t = await tenant("s6-pending");
    const fp = `dev_cloud01d1_s6_${RUN}`;
    const bound = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: "Kasse", fingerprint: fp });
    expect(bound.kind).toBe("pending");
    const id = String((bound as { device: { id: string } }).device.id);
    expect((await (await pay(t, "starter")).run()).success).toBe(true);
    const row = (await sql`SELECT status, pending_license_id FROM devices WHERE id = ${id}::uuid`)[0];
    expect(row).toMatchObject({ status: "pending_approval", pending_license_id: t.trialLic });
    const approve = await approvePortalDevice(id, { customerId: t.cust, orgId: t.org });
    expect(approve.ok).toBe(false);
    // Workaround that exists today: the POS binds again with the paid key → a second pending row for the paid licence.
    const paid = (await paidLicense(t))!;
    const rebind = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: fp });
    expect(rebind.kind).toBe("pending");
    const id2 = String((rebind as { device: { id: string } }).device.id);
    expect(id2).not.toBe(id);
    expect((await approvePortalDevice(id2, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    const all = await sql`SELECT status FROM devices WHERE org_id = ${t.org}::uuid ORDER BY created_at`;
    expect(all.map((r) => r.status)).toEqual(["pending_approval", "active"]);
  });

  it("S7 trial with a blocked device → paid: the blocked register keeps its trial binding and cannot move", async () => {
    const t = await tenant("s7-blocked");
    const fp = `dev_cloud01d1_s7_${RUN}`;
    const id = await activeDevice(t, fp);
    expect((await blockPortalDevice(id, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    expect((await (await pay(t, "pro")).run()).success).toBe(true);
    const paid = (await paidLicense(t))!;
    const row = (await sql`SELECT status, license_id FROM devices WHERE id = ${id}::uuid`)[0];
    expect(row).toMatchObject({ status: "blocked", license_id: t.trialLic });
    expect(await seatsUsed(paid.id)).toBe(0);
    // Blocked rows are not matched as "active elsewhere", so a re-bind creates a second device row (pending).
    const rebind = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: fp });
    expect(rebind.kind).toBe("pending");
    expect(Number((await sql`SELECT count(*)::int AS n FROM devices WHERE org_id = ${t.org}::uuid`)[0].n)).toBe(2);
  });

  it("S8a duplicate webhook delivered twice in sequence: one paid licence, second call is a no-op", async () => {
    const t = await tenant("s8a-dup");
    const p = await pay(t, "starter");
    const a = await p.run();
    const b = await p.run();
    expect(a.createdLicenseId).toBeTruthy();
    expect(b.message).toMatch(/already paid/);
    const n = (await sql`SELECT count(*)::int AS n FROM licenses WHERE org_id = ${t.org} AND plan = 'starter'`)[0].n;
    expect(n).toBe(1);
    const pays = (await sql`SELECT count(*)::int AS n FROM payments WHERE org_id = ${t.org}::uuid`)[0].n;
    expect(pays).toBe(1);
  });

  it("S8b duplicate webhook delivered concurrently: records how many licences/payments result", async () => {
    const t = await tenant("s8b-race");
    const p = await pay(t, "starter");
    const results = await Promise.allSettled([p.run(), p.run(), p.run()]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const lic = (await sql`SELECT count(*)::int AS n FROM licenses WHERE org_id = ${t.org} AND plan = 'starter' AND status = 'active'`)[0].n;
    const pays = (await sql`SELECT count(*)::int AS n FROM payments WHERE org_id = ${t.org}::uuid`)[0].n;
    // Pinned so a change in race behaviour is visible; see report CLOUD.01D.1 for the observed values.
    expect(lic).toBeGreaterThanOrEqual(1);
    expect(pays).toBeGreaterThanOrEqual(1);
    console.info(`[CLOUD.01D.1 S8b] active starter licences=${lic} payments=${pays}`);
  });

  it("S9a reordered PayPal events (SALE.COMPLETED before ORDER.APPROVED): one licence", async () => {
    const t = await tenant("s9a-order");
    const p = await pay(t, "pro");
    expect((await webhooks.processPayPalEvent("PAYMENT.SALE.COMPLETED", p.event)).success).toBe(true);
    expect((await webhooks.processPayPalEvent("CHECKOUT.ORDER.APPROVED", p.event)).message).toMatch(/already paid/);
    const n = (await sql`SELECT count(*)::int AS n FROM licenses WHERE org_id = ${t.org} AND plan = 'pro'`)[0].n;
    expect(n).toBe(1);
  });

  it("S9b delayed payment after the trial already expired: device stays on the expired trial", async () => {
    const t = await tenant("s9b-late", { validDays: -1, status: "expired" });
    // Device approved while the trial was valid (simulated directly; approval of an expired trial is refused).
    const dev = randomUUID();
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, fingerprint, station_code, approved_at)
      VALUES (${dev}::uuid, ${t.org}::uuid, ${t.cust}::uuid, 'Kasse', 'pos', 'active', ${t.trialLic}, ${`dev_cloud01d1_s9b_${RUN}`}, 'K01', NOW() - interval '2 days')`;
    expect((await (await pay(t, "starter")).run()).success).toBe(true);
    const paid = (await paidLicense(t))!;
    expect((await sql`SELECT status FROM licenses WHERE id = ${t.trialLic}`)[0].status).toBe("expired");
    expect((await authenticatePosDevice({ deviceId: dev, licenseKey: paid.key })).ok).toBe(false);
    const rebind = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: `dev_cloud01d1_s9b_${RUN}` });
    expect(rebind).toMatchObject({ kind: "error", reason: "device_license_mismatch" });
  });

  it("S11b today's only workaround (release in Business, re-activate, approve) yields a NEW register identity", async () => {
    const t = await tenant("s11b-workaround");
    const fp = `dev_cloud01d1_s11b_${RUN}`;
    const oldId = await activeDevice(t, fp);
    await history(t, oldId);
    const oldRow = (await sql`SELECT station_code FROM devices WHERE id = ${oldId}::uuid`)[0];
    expect((await (await pay(t, "starter")).run()).success).toBe(true);
    const paid = (await paidLicense(t))!;
    expect((await releasePortalDevice(oldId, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    const rebind = await bindDeviceRequest({ licenseKey: paid.key, deviceName: "Kasse", fingerprint: fp });
    expect(rebind.kind).toBe("pending");
    const newId = String((rebind as { device: { id: string } }).device.id);
    expect((await approvePortalDevice(newId, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    expect(newId).not.toBe(oldId);
    const newRow = (await sql`SELECT station_code, status FROM devices WHERE id = ${newId}::uuid`)[0];
    expect(newRow.status).toBe("active");
    expect(newRow.station_code).not.toBe(oldRow.station_code);
    // History and employee assignments stay on the released old device id.
    expect(Number((await sql`SELECT count(*)::int AS n FROM pos_receipts WHERE device_id = ${oldId}::uuid`)[0].n)).toBe(1);
    expect(Number((await sql`SELECT count(*)::int AS n FROM employee_device_assignments WHERE device_id = ${newId}::uuid`)[0].n)).toBe(0);
    console.info(`[CLOUD.01D.1 S11b] station ${oldRow.station_code} -> ${newRow.station_code}`);
  });

  it("S12 cross-organization isolation: paying in org A changes nothing in org B", async () => {
    const a = await tenant("s12-a");
    const b = await tenant("s12-b");
    const devA = await activeDevice(a, `dev_cloud01d1_s12a_${RUN}`);
    await activeDevice(b, `dev_cloud01d1_s12b_${RUN}`);
    const beforeB = await snapshot(b);
    expect((await (await pay(a, "pro")).run()).success).toBe(true);
    expect(await snapshot(b)).toEqual(beforeB);
    // A's paid key never authenticates B's device, and B's trial key never A's device.
    const paidA = (await paidLicense(a))!;
    const devB = beforeB.devices[0].id;
    expect((await authenticatePosDevice({ deviceId: devB, licenseKey: paidA.key })).ok).toBe(false);
    expect((await authenticatePosDevice({ deviceId: devA, licenseKey: b.trialKey })).ok).toBe(false);
    // Same fingerprint in another org is a different tenant: binding there creates B's own pending row.
    const cross = await bindDeviceRequest({ licenseKey: b.trialKey, deviceName: "Kasse", fingerprint: `dev_cloud01d1_s12a_${RUN}` });
    expect(cross.kind).toBe("pending");
    expect(String((cross as { device: { orgId: string } }).device.orgId)).toBe(b.org);
  });
});
