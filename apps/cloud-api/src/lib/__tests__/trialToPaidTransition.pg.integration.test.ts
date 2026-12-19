import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Portal checkout: the PayPal capture is the only provider call; it is replaced by a stub.
// No request ever leaves the process.
vi.mock("../../billing/providers/paypal/PayPalProvider.js", () => ({
  PayPalProvider: class {
    async captureOrder() {
      return { success: true };
    }
  },
}));

import { WebhookProcessor } from "../../billing/WebhookProcessor.js";
import { registerPortalUpgradeRoutes } from "../../routes/portal-upgrade.js";
import { verifyLicenseForPos } from "../../services/licensingService.js";
import { bindDeviceRequest } from "../deviceBindService.js";
import { customerHasUsedTrial, TRIAL_CONVERTED_EVENT, PLAN_CONVERTED_EVENT } from "../finalizePaidLicenseAfterPayment.js";
import { loadOrgEntitlement, SUBSCRIPTION_LIFECYCLE_ENV } from "../orgSubscriptionLifecycle.js";
import { authenticateDeviceHeartbeat, authenticatePosDevice } from "../posDeviceAuth.js";
import { approvePortalDevice, blockPortalDevice } from "../portalDeviceService.js";
import { processStripePaidInvoice } from "../processStripePaidInvoice.js";

/**
 * CLOUD.01D.1 / CLOUD.01D.2 — Trial → paid licence transition (R1).
 *
 * Drives the live code paths end to end against a disposable PostgreSQL database
 * (guarded by pgTestTarget.setup.ts): trial licence → /devices/bind service → portal
 * approval → simulated payment (PayPal webhook, Stripe invoice.paid, Portal PayPal
 * return with a stubbed capture) → ensurePaidLicenseAfterSuccessfulPayment → POS
 * verify / device auth / heartbeat auth / re-bind / entitlement.
 *
 * Expected behaviour (CLOUD.01D.2, option A): the trial licence is upgraded IN PLACE —
 * same licence id and key — so the existing register keeps working without manual steps.
 *
 * Every scenario uses its own synthetic organization (slug prefix "cloud01d1-");
 * nothing is deleted afterwards because the target database is disposable. A test-only
 * fault trigger is created on license_events and dropped again in afterAll.
 * Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const RUN = randomUUID().slice(0, 8);

type Plan = "starter" | "pro" | "business";
type Tenant = { org: string; cust: string; trialLic: string; trialKey: string };
const CAP: Record<Plan, number> = { starter: 1, pro: 3, business: 5 };

describe.skipIf(!LIVE)("CLOUD.01D.2 trial → paid licence conversion", { timeout: 60_000 }, () => {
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
              NOW() - interval '40 days', NOW() + make_interval(days => ${days}))`;
    return { org, cust, trialLic, trialKey };
  }

  async function activeDevice(t: Tenant, fingerprint: string, licenseKey = t.trialKey, name = "Kasse") {
    const bound = await bindDeviceRequest({ licenseKey, deviceName: name, fingerprint });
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

  /** PayPal webhook path (also the base fixture for the other providers). */
  async function invoiceFor(t: Tenant, plan: Plan, provider = "paypal") {
    const sub = randomUUID();
    const inv = randomUUID();
    const stripeSub = `sub_sim_${RUN}_${++seq}`;
    await sql`INSERT INTO subscriptions (id, org_id, customer_id, plan, status, price_cents, currency, current_period_end, provider, provider_env, provider_subscription_id)
      VALUES (${sub}::uuid, ${t.org}::uuid, ${t.cust}::uuid, ${plan}, 'pending', 1499, 'EUR', NOW() + interval '1 month',
              ${provider}, 'test', ${provider === "stripe" ? stripeSub : null})`;
    await sql`INSERT INTO invoices (id, org_id, customer_id, subscription_id, number, amount_cents, currency, status, provider_env)
      VALUES (${inv}::uuid, ${t.org}::uuid, ${t.cust}::uuid, ${sub}::uuid, ${`SIM-${RUN}-${++seq}`}, 1499, 'EUR', 'open', 'test')`;
    return { sub, inv, stripeSub };
  }

  async function payPayPal(t: Tenant, plan: Plan) {
    const f = await invoiceFor(t, plan);
    const event = { resource: { id: `SIM-ORDER-${f.inv.slice(0, 8)}`, custom_id: f.inv } };
    return { ...f, event, run: () => webhooks.processPayPalEvent("PAYMENT.SALE.COMPLETED", event) };
  }

  async function payStripe(t: Tenant, plan: Plan) {
    const f = await invoiceFor(t, plan, "stripe");
    const now = Math.floor(Date.now() / 1000);
    const invoice = {
      id: `in_sim_${RUN}_${++seq}`,
      subscription: f.stripeSub,
      customer: `cus_sim_${RUN}`,
      livemode: false,
      period_start: now,
      period_end: now + 31 * 86400,
      amount_paid: 1499,
      currency: "eur",
      metadata: { invoiceId: f.inv, plan },
      lines: { data: [{ price: { metadata: { plan } } }] },
    };
    return { ...f, run: () => processStripePaidInvoice({ invoice }) };
  }

  let portalApp: ReturnType<typeof Fastify>;
  async function payPortal(t: Tenant, plan: Plan) {
    const f = await invoiceFor(t, plan);
    const res = await portalApp.inject({
      method: "GET",
      url: `/portal/upgrade/paypal-return?invoiceId=${f.inv}&token=SIM-PORTAL-${f.inv.slice(0, 8)}`,
    });
    return { ...f, status: res.statusCode, location: String(res.headers.location ?? "") };
  }

  async function snapshot(t: Tenant) {
    return {
      org: (await sql`SELECT id::text FROM orgs WHERE id = ${t.org}::uuid`)[0],
      devices: await sql`SELECT id::text, name, station_code, status, license_id, pending_license_id, fingerprint, approved_at FROM devices WHERE org_id = ${t.org}::uuid ORDER BY created_at`,
      assignments: await sql`SELECT employee_id::text, device_id::text FROM employee_device_assignments WHERE org_id = ${t.org}::uuid ORDER BY employee_id`,
      orders: Number((await sql`SELECT count(*)::int AS n FROM pos_orders WHERE org_id = ${t.org}::uuid`)[0].n),
      receipts: Number((await sql`SELECT count(*)::int AS n FROM pos_receipts WHERE org_id = ${t.org}::uuid`)[0].n),
    };
  }

  const license = async (id: string) =>
    (await sql`SELECT id, key, plan, max_devices, status, subscription_id::text AS subscription_id, valid_until FROM licenses WHERE id = ${id}`)[0];
  const licenseCount = async (t: Tenant) => Number((await sql`SELECT count(*)::int AS n FROM licenses WHERE org_id = ${t.org}`)[0].n);
  const events = async (licenseId: string, type: string) =>
    Number((await sql`SELECT count(*)::int AS n FROM license_events WHERE license_id = ${licenseId} AND type = ${type}`)[0].n);
  const seatsUsed = async (licenseId: string) =>
    Number((await sql`SELECT count(*)::int AS n FROM devices WHERE license_id = ${licenseId} AND status IN ('active','blocked') AND archived_at IS NULL`)[0].n);
  const subStatus = async (id: string) => (await sql`SELECT status FROM subscriptions WHERE id = ${id}::uuid`)[0].status as string;

  /** The register keeps working with its existing identity (key + device id). */
  async function expectRegisterWorks(t: Tenant, deviceId: string, fingerprint: string) {
    const verify = await verifyLicenseForPos({ licenseKey: t.trialKey, deviceId } as never);
    expect(verify.ok).toBe(true);
    const auth = await authenticatePosDevice({ deviceId, licenseKey: t.trialKey });
    expect(auth.ok).toBe(true);
    const beat = await authenticateDeviceHeartbeat(deviceId, t.trialKey);
    expect(beat.ok).toBe(true);
    const rebind = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: "Kasse", fingerprint });
    expect(rebind).toMatchObject({ kind: "active", created: false });
    expect(String((rebind as { device: { id: string } }).device.id)).toBe(deviceId);
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL || "", { max: 4 });
    // Test-only fault injection for the rollback/retry scenario (disposable database only).
    await sql`CREATE TABLE IF NOT EXISTS cloud01d1_fault (license_id text PRIMARY KEY)`;
    await sql.unsafe(`CREATE OR REPLACE FUNCTION cloud01d1_fault_fn() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM cloud01d1_fault f WHERE f.license_id = NEW.license_id) THEN
          RAISE EXCEPTION 'cloud01d1 injected fault';
        END IF;
        RETURN NEW;
      END $$`);
    await sql.unsafe(`DROP TRIGGER IF EXISTS cloud01d1_fault_trg ON license_events`);
    await sql.unsafe(`CREATE TRIGGER cloud01d1_fault_trg BEFORE INSERT ON license_events FOR EACH ROW EXECUTE FUNCTION cloud01d1_fault_fn()`);
    portalApp = Fastify();
    await registerPortalUpgradeRoutes(portalApp);
    await portalApp.ready();
  });

  afterAll(async () => {
    await portalApp?.close();
    await sql.unsafe(`DROP TRIGGER IF EXISTS cloud01d1_fault_trg ON license_events`);
    await sql.unsafe(`DROP FUNCTION IF EXISTS cloud01d1_fault_fn()`);
    await sql`DROP TABLE IF EXISTS cloud01d1_fault`;
    delete process.env[SUBSCRIPTION_LIFECYCLE_ENV];
    await sql.end();
  });

  /** Scenarios 1–4 (+ Stripe and Portal payment paths): one approved register, then paid. */
  for (const [no, label, plan, path] of [
    [1, "web", "starter", "paypal_webhook"],
    [2, "windows", "starter", "paypal_webhook"],
    [3, "web", "pro", "stripe_invoice_paid"],
    [4, "web", "business", "portal_checkout"],
    ["4b", "windows", "pro", "portal_checkout"],
    ["4c", "web", "business", "stripe_invoice_paid"],
  ] as const) {
    describe(`S${no} trial + approved ${label} register → ${plan} via ${path}`, () => {
      let t: Tenant;
      let deviceId: string;
      let fp: string;
      let sub: string;
      let before: Awaited<ReturnType<typeof snapshot>>;
      let after: Awaited<ReturnType<typeof snapshot>>;

      beforeAll(async () => {
        t = await tenant(`s${no}-${plan}`);
        fp = `dev_cloud01d1_${label}_${no}_${RUN}`;
        deviceId = await activeDevice(t, fp);
        await history(t, deviceId);
        before = await snapshot(t);
        if (path === "paypal_webhook") {
          const p = await payPayPal(t, plan);
          sub = p.sub;
          expect((await p.run()).success).toBe(true);
        } else if (path === "stripe_invoice_paid") {
          const p = await payStripe(t, plan);
          sub = p.sub;
          expect((await p.run()).success).toBe(true);
        } else {
          const p = await payPortal(t, plan);
          sub = p.sub;
          expect(p.status).toBe(302);
          expect(p.location).toContain("status=success");
        }
        after = await snapshot(t);
      });

      it("upgrades the trial licence in place: same id and key, paid plan, seat cap, subscription, active", async () => {
        const l = await license(t.trialLic);
        expect(l.key).toBe(t.trialKey);
        expect(l.plan).toBe(plan);
        expect(l.max_devices).toBe(CAP[plan]);
        expect(l.subscription_id).toBe(sub);
        expect(l.status).toBe("active");
        expect(new Date(l.valid_until).getTime()).toBeGreaterThan(Date.now() + 20 * 86400_000);
        expect(await licenseCount(t)).toBe(1);
        expect(await events(t.trialLic, TRIAL_CONVERTED_EVENT)).toBe(1);
        expect(await subStatus(sub)).toBe("active");
      });

      it("preserves organization, device identity, K01, name, approval, assignments, orders and receipts", () => {
        expect(after).toEqual(before);
        expect(after.devices[0].station_code).toBe("K01");
        expect(after.devices[0].license_id).toBe(t.trialLic);
      });

      it("keeps the existing register working: verify, device auth, heartbeat, re-bind; 1 seat used", async () => {
        await expectRegisterWorks(t, deviceId, fp);
        expect(await seatsUsed(t.trialLic)).toBe(1);
        expect((await snapshot(t)).devices).toHaveLength(1);
      });

      it("records the durable trial history (one trial per customer)", async () => {
        expect(await customerHasUsedTrial(t.org, t.cust)).toBe(true);
      });
    });
  }

  it("S5 trial without devices → paid: same licence, its key binds a new register normally", async () => {
    const t = await tenant("s5-nodevice");
    expect((await (await payPayPal(t, "starter")).run()).success).toBe(true);
    expect((await license(t.trialLic)).plan).toBe("starter");
    await activeDevice(t, `dev_cloud01d1_s5_${RUN}`);
    expect(await seatsUsed(t.trialLic)).toBe(1);
  });

  it("S6 pending request survives the conversion and can be approved on the paid licence (no second row)", async () => {
    const t = await tenant("s6-pending");
    const fp = `dev_cloud01d1_s6_${RUN}`;
    const bound = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: "Kasse", fingerprint: fp });
    expect(bound.kind).toBe("pending");
    const id = String((bound as { device: { id: string } }).device.id);
    expect((await (await payPayPal(t, "pro")).run()).success).toBe(true);
    expect((await sql`SELECT status, pending_license_id FROM devices WHERE id = ${id}::uuid`)[0]).toMatchObject({
      status: "pending_approval",
      pending_license_id: t.trialLic,
    });
    expect((await approvePortalDevice(id, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    const rows = await sql`SELECT id::text, status, station_code FROM devices WHERE org_id = ${t.org}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, status: "active", station_code: "K01" });
  });

  it("S7 blocked register stays blocked (not reactivated) and keeps its seat on the converted licence", async () => {
    const t = await tenant("s7-blocked");
    const fp = `dev_cloud01d1_s7_${RUN}`;
    const id = await activeDevice(t, fp);
    expect((await blockPortalDevice(id, { customerId: t.cust, orgId: t.org })).ok).toBe(true);
    expect((await (await payPayPal(t, "pro")).run()).success).toBe(true);
    expect((await sql`SELECT status, license_id FROM devices WHERE id = ${id}::uuid`)[0]).toMatchObject({
      status: "blocked",
      license_id: t.trialLic,
    });
    expect(await seatsUsed(t.trialLic)).toBe(1);
    expect(await authenticatePosDevice({ deviceId: id, licenseKey: t.trialKey })).toMatchObject({ ok: false });
  });

  it("S8a duplicate webhook in sequence: one conversion, one payment", async () => {
    const t = await tenant("s8a-dup");
    const p = await payPayPal(t, "starter");
    const a = await p.run();
    const b = await p.run();
    expect(a.createdLicenseId).toBe(t.trialLic);
    expect(b.message).toMatch(/already paid/);
    expect(b.createdLicenseId).toBe(t.trialLic);
    expect(await events(t.trialLic, TRIAL_CONVERTED_EVENT)).toBe(1);
    expect(Number((await sql`SELECT count(*)::int AS n FROM payments WHERE org_id = ${t.org}::uuid`)[0].n)).toBe(1);
    expect(await licenseCount(t)).toBe(1);
  });

  it("S8b duplicate webhook concurrently (3x): one conversion, one licence", async () => {
    const t = await tenant("s8b-race");
    const p = await payPayPal(t, "starter");
    await Promise.allSettled([p.run(), p.run(), p.run()]);
    // A losing concurrent delivery may fail on the unique payment index; the provider redelivers.
    await p.run();
    expect(await events(t.trialLic, TRIAL_CONVERTED_EVENT)).toBe(1);
    expect(await licenseCount(t)).toBe(1);
    expect((await license(t.trialLic)).plan).toBe("starter");
    expect(Number((await sql`SELECT count(*)::int AS n FROM payments WHERE org_id = ${t.org}::uuid`)[0].n)).toBe(1);
  });

  it("S8c concurrent conversion calls for two different subscriptions serialize (advisory lock)", async () => {
    const t = await tenant("s8c-twosubs");
    const a = await payPayPal(t, "starter");
    const b = await payStripe(t, "pro");
    await Promise.all([a.run(), b.run()]);
    const active = await sql`SELECT id, plan FROM licenses WHERE org_id = ${t.org} AND status = 'active'`;
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(t.trialLic);
    expect(["starter", "pro"]).toContain(active[0].plan);
    // Whichever ran second must have converted the result of the first in place (no new key).
    expect(await licenseCount(t)).toBe(1);
  });

  it("S9a reordered PayPal events (SALE.COMPLETED before ORDER.APPROVED): one conversion", async () => {
    const t = await tenant("s9a-order");
    const p = await payPayPal(t, "pro");
    expect((await webhooks.processPayPalEvent("PAYMENT.SALE.COMPLETED", p.event)).success).toBe(true);
    expect((await webhooks.processPayPalEvent("CHECKOUT.ORDER.APPROVED", p.event)).message).toMatch(/already paid/);
    expect(await events(t.trialLic, TRIAL_CONVERTED_EVENT)).toBe(1);
    expect(await licenseCount(t)).toBe(1);
  });

  it("S9b payment after the trial expired: licence reactivated in place, register works again", async () => {
    const t = await tenant("s9b-late", { validDays: -1, status: "expired" });
    const fp = `dev_cloud01d1_s9b_${RUN}`;
    const dev = randomUUID();
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id, fingerprint, station_code, approved_at)
      VALUES (${dev}::uuid, ${t.org}::uuid, ${t.cust}::uuid, 'Kasse', 'pos', 'active', ${t.trialLic}, ${fp}, 'K01', NOW() - interval '2 days')`;
    expect((await authenticatePosDevice({ deviceId: dev, licenseKey: t.trialKey })).ok).toBe(false);
    expect((await (await payPayPal(t, "starter")).run()).success).toBe(true);
    expect((await license(t.trialLic)).status).toBe("active");
    await expectRegisterWorks(t, dev, fp);
  });

  it("R5 a revoked trial is never revived: a new licence is issued, the revoked one stays revoked", async () => {
    const t = await tenant("r5-revoked", { status: "revoked" });
    const res = await (await payPayPal(t, "starter")).run();
    expect(res.success).toBe(true);
    expect(res.createdLicenseId).toBeTruthy();
    expect(res.createdLicenseId).not.toBe(t.trialLic);
    expect((await license(t.trialLic)).status).toBe("revoked");
  });

  it("R7 manual grants (no subscription) are not modified; the trial is converted", async () => {
    const t = await tenant("r7-manual");
    const manual = randomUUID();
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status, valid_until)
      VALUES (${manual}, ${t.org}, ${t.cust}::uuid, ${key("MANUAL")}, 'pro', 4, 'active', NOW() + interval '1 year')`;
    const beforeManual = await license(manual);
    expect((await (await payPayPal(t, "starter")).run()).success).toBe(true);
    expect(await license(manual)).toEqual(beforeManual);
    expect((await license(t.trialLic)).plan).toBe("starter");
  });

  it("R11 conversion failure rolls back completely; a retried webhook completes it", async () => {
    const t = await tenant("r11-rollback");
    const fp = `dev_cloud01d1_r11_${RUN}`;
    const dev = await activeDevice(t, fp);
    const beforeLic = await license(t.trialLic);
    const p = await payPayPal(t, "pro");
    await sql`INSERT INTO cloud01d1_fault (license_id) VALUES (${t.trialLic})`;
    await expect(p.run()).rejects.toThrow(/injected fault/);
    // No partial licence change and no extra licence.
    expect(await license(t.trialLic)).toEqual(beforeLic);
    expect(await licenseCount(t)).toBe(1);
    await sql`DELETE FROM cloud01d1_fault WHERE license_id = ${t.trialLic}`;
    const retry = await p.run();
    expect(retry.message).toMatch(/already paid/);
    expect(retry.createdLicenseId).toBe(t.trialLic);
    expect((await license(t.trialLic)).plan).toBe("pro");
    expect(await events(t.trialLic, TRIAL_CONVERTED_EVENT)).toBe(1);
    expect(Number((await sql`SELECT count(*)::int AS n FROM payments WHERE org_id = ${t.org}::uuid`)[0].n)).toBe(1);
    await expectRegisterWorks(t, dev, fp);
  });

  describe("U upgrades via a new subscription (portal upgrade flow)", () => {
    it("U1 Starter → Pro → Business: same licence and key, caps 1 → 3 → 5, old subscriptions cancelled", async () => {
      const t = await tenant("u1-upgrade");
      const fp = `dev_cloud01d1_u1_${RUN}`;
      const dev = await activeDevice(t, fp);
      const s1 = await payPayPal(t, "starter");
      await s1.run();
      const s2 = await payPortal(t, "pro");
      expect(s2.location).toContain("status=success");
      let l = await license(t.trialLic);
      expect(l).toMatchObject({ plan: "pro", max_devices: 3, subscription_id: s2.sub, key: t.trialKey, status: "active" });
      expect(await subStatus(s1.sub)).toBe("cancelled");
      const s3 = await payStripe(t, "business");
      expect((await s3.run()).success).toBe(true);
      l = await license(t.trialLic);
      expect(l).toMatchObject({ plan: "business", max_devices: 5, subscription_id: s3.sub, key: t.trialKey });
      expect(await subStatus(s2.sub)).toBe("cancelled");
      expect(await events(t.trialLic, PLAN_CONVERTED_EVENT)).toBe(2);
      expect(await licenseCount(t)).toBe(1);
      await expectRegisterWorks(t, dev, fp);
      // The additional seats are usable.
      await activeDevice(t, `dev_cloud01d1_u1b_${RUN}`);
      expect(await seatsUsed(t.trialLic)).toBe(2);
    });

    it("U2 same-tier switch (new Starter subscription) keeps the licence and key", async () => {
      const t = await tenant("u2-sametier");
      const dev = await activeDevice(t, `dev_cloud01d1_u2_${RUN}`);
      const a = await payPayPal(t, "starter");
      await a.run();
      const b = await payPayPal(t, "starter");
      await b.run();
      expect(await license(t.trialLic)).toMatchObject({ plan: "starter", subscription_id: b.sub, key: t.trialKey });
      expect(await subStatus(a.sub)).toBe("cancelled");
      expect((await authenticatePosDevice({ deviceId: dev, licenseKey: t.trialKey })).ok).toBe(true);
    });
  });

  describe("D downgrades (existing policy, documented)", () => {
    it("D1 new Starter subscription while Pro with 2 occupied seats is active: licence unchanged, data kept", async () => {
      const t = await tenant("d1-downgrade-newsub");
      await (await payPayPal(t, "pro")).run();
      await activeDevice(t, `dev_cloud01d1_d1a_${RUN}`);
      await activeDevice(t, `dev_cloud01d1_d1b_${RUN}`);
      const before = await license(t.trialLic);
      const res = await (await payPayPal(t, "starter")).run();
      expect(res.success).toBe(true);
      expect(res.createdLicenseId).toBeUndefined();
      expect(await license(t.trialLic)).toEqual(before);
      expect(await seatsUsed(t.trialLic)).toBe(2);
    });

    it("D2 Stripe in-subscription plan change Pro → Starter with 2 occupied seats: cap 1, both registers stay active", async () => {
      const t = await tenant("d2-downgrade-stripe");
      const s = await payStripe(t, "pro");
      await s.run();
      const a = await activeDevice(t, `dev_cloud01d1_d2a_${RUN}`);
      const b = await activeDevice(t, `dev_cloud01d1_d2b_${RUN}`);
      const now = Math.floor(Date.now() / 1000);
      await processStripePaidInvoice({
        invoice: {
          id: `in_sim_${RUN}_${++seq}`,
          subscription: s.stripeSub,
          customer: `cus_sim_${RUN}`,
          livemode: false,
          period_start: now,
          period_end: now + 31 * 86400,
          amount_paid: 1499,
          currency: "eur",
          metadata: { invoiceId: s.inv, plan: "starter" },
          lines: { data: [{ price: { metadata: { plan: "starter" } } }] },
        },
      });
      expect(await license(t.trialLic)).toMatchObject({ plan: "starter", max_devices: 1 });
      const rows = await sql`SELECT id::text, status FROM devices WHERE id IN (${a}::uuid, ${b}::uuid)`;
      expect(rows.every((r) => r.status === "active")).toBe(true);
      expect(await seatsUsed(t.trialLic)).toBe(2);
      // Over-allocation: a third register cannot be approved.
      const third = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: "Kasse", fingerprint: `dev_cloud01d1_d2c_${RUN}` });
      const id3 = String((third as { device: { id: string } }).device.id);
      expect((await approvePortalDevice(id3, { customerId: t.cust, orgId: t.org })).ok).toBe(false);
    });
  });

  describe("L CAISTY_SUBSCRIPTION_LIFECYCLE", () => {
    async function lifecycleRow(t: Tenant, state: "trialing" | "suspended", adminId: string | null) {
      const started = new Date(Date.now() - 40 * 86400_000);
      const ends = new Date(started.getTime() + 720 * 3600_000);
      await sql`INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, enforced,
          last_action, revision, change_source, change_reason, updated_by_admin_user_id, suspended_from)
        VALUES (${t.org}::uuid, ${state}, 'trial', ${started}, ${ends}, true,
          ${state === "trialing" ? "start_trial" : "suspend"}, 1, ${adminId ? "admin" : "self_service"},
          'CLOUD.01D.2 synthetic lifecycle', ${adminId}, ${state === "suspended" ? "trialing" : null})`;
    }

    it("L1 expired self-service trial + payment: entitlement becomes active on the paid plan; binding allowed", async () => {
      process.env[SUBSCRIPTION_LIFECYCLE_ENV] = "on";
      try {
        const t = await tenant("l1-lifecycle");
        await lifecycleRow(t, "trialing", null);
        const before = await loadOrgEntitlement(t.org);
        expect(before).toMatchObject({ status: "ok" });
        expect((before as { entitlement: { newSalesAllowed: boolean } }).entitlement.newSalesAllowed).toBe(false);
        const blocked = await bindDeviceRequest({ licenseKey: t.trialKey, deviceName: "Kasse", fingerprint: `dev_cloud01d1_l1_${RUN}` });
        expect(blocked).toMatchObject({ kind: "error", reason: "subscription_new_sales_blocked" });
        expect((await (await payPayPal(t, "pro")).run()).success).toBe(true);
        const after = await loadOrgEntitlement(t.org);
        expect((after as { entitlement: { state: string; plan: string; newSalesAllowed: boolean } }).entitlement).toMatchObject({
          state: "active",
          plan: "pro",
          newSalesAllowed: true,
        });
        // Stored lifecycle row is unchanged (no silent data change).
        expect((await sql`SELECT state, plan, revision FROM org_subscription_lifecycle WHERE org_id = ${t.org}::uuid`)[0]).toMatchObject({
          state: "trialing",
          plan: "trial",
          revision: 1,
        });
        await activeDevice(t, `dev_cloud01d1_l1_${RUN}`);
      } finally {
        delete process.env[SUBSCRIPTION_LIFECYCLE_ENV];
      }
    });

    it("L2 an administrator-suspended lifecycle is not lifted by a payment", async () => {
      const t = await tenant("l2-suspended");
      const admin = randomUUID();
      await sql`INSERT INTO admin_users (id, email, name, password_hash) VALUES (${admin}::uuid, ${`admin-${RUN}-${++seq}@cloud01d1.local`}, 'Synthetic admin', 'x')`;
      await lifecycleRow(t, "suspended", admin);
      expect((await (await payPayPal(t, "pro")).run()).success).toBe(true);
      const ent = await loadOrgEntitlement(t.org);
      expect((ent as { entitlement: { state: string; newSalesAllowed: boolean } }).entitlement).toMatchObject({
        state: "suspended",
        newSalesAllowed: false,
      });
    });
  });

  it("S12 cross-organization isolation: paying in org A changes nothing in org B", async () => {
    const a = await tenant("s12-a");
    const b = await tenant("s12-b");
    const devA = await activeDevice(a, `dev_cloud01d1_s12a_${RUN}`);
    await activeDevice(b, `dev_cloud01d1_s12b_${RUN}`);
    const beforeB = await snapshot(b);
    const licB = await license(b.trialLic);
    expect((await (await payPayPal(a, "pro")).run()).success).toBe(true);
    expect(await snapshot(b)).toEqual(beforeB);
    expect(await license(b.trialLic)).toEqual(licB);
    const devB = beforeB.devices[0].id;
    expect((await authenticatePosDevice({ deviceId: devB, licenseKey: a.trialKey })).ok).toBe(false);
    expect((await authenticatePosDevice({ deviceId: devA, licenseKey: b.trialKey })).ok).toBe(false);
    expect(await customerHasUsedTrial(a.org, b.cust)).toBe(false);
  });
});
