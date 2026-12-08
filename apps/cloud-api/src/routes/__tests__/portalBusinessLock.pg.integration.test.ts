import Fastify, { type FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { countryConfigService } from "../../countryConfig/CountryConfigService.js";
import { signPortalToken } from "../../lib/portalJwt.js";
import { registerPortalBusinessRoutes } from "../portal-business.js";

/**
 * BUSINESS.PROFILE.FIX.1 — PATCH /portal/business against live PostgreSQL in
 * isolated organizations that are removed afterwards. Host vitest skips this
 * file unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "b9f10001-aaaa-4aa1-8a01-0000000b9f11";
const CUST = "b9f10002-aaaa-4aa1-8a01-0000000b9f12";
const LIC = "b9f10003-aaaa-4aa1-8a01-0000000b9f13";
const DEV = "b9f10004-aaaa-4aa1-8a01-0000000b9f14";
const FRESH_ORG = "b9f10005-aaaa-4aa1-8a01-0000000b9f15";
const FRESH_CUST = "b9f10006-aaaa-4aa1-8a01-0000000b9f16";

describe.skipIf(!LIVE)("BUSINESS.PROFILE.FIX.1 live country/currency lock", () => {
  let sql: ReturnType<typeof postgres>;
  let app: FastifyInstance;
  let merchantBefore: unknown;

  const merchantProfile = async () =>
    (
      await sql`SELECT country, currency, currency_locked_at, config_version
                FROM business_profiles WHERE org_id = ${MERCHANT_ORG}::uuid`
    )[0];

  const profile = async (orgId: string) =>
    (
      await sql`SELECT country, currency, currency_locked_at, legal_name, default_language,
                       business_address_json->>'city' AS city
                FROM business_profiles WHERE org_id = ${orgId}::uuid`
    )[0];

  const patch = (orgId: string, customerId: string, body: Record<string, unknown>) =>
    app.inject({
      method: "PATCH",
      url: "/portal/business",
      headers: { authorization: `Bearer ${signPortalToken({ orgId, customerId })}` },
      payload: body,
    });

  async function cleanup() {
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    for (const [orgId, custId] of [[ORG, CUST], [FRESH_ORG, FRESH_CUST]]) {
      await sql`DELETE FROM business_profiles WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM customers WHERE id = ${custId}::uuid`;
      await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
    }
  }

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL || "", { max: 2 });
    merchantBefore = await merchantProfile();
    await cleanup();
    for (const [orgId, custId, slug] of [
      [ORG, CUST, "bp-fix1-locked"],
      [FRESH_ORG, FRESH_CUST, "bp-fix1-fresh"],
    ]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    }
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, 'CSTY-bp-fix1', 'pro', 2, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'BP1', 'pos', 'active', ${LIC})`;
    // Activated organization: TN/TND with the lock set at first activation.
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country, currency_locked_at, business_address_json)
      VALUES (${ORG}::uuid, 'bp-fix1-locked', 'TND', 'TN', NOW() - interval '1 day',
              '{"street":"Rue 1","city":"Tunis","zip":"1000","country":"TN"}'::jsonb)`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${FRESH_ORG}::uuid, 'bp-fix1-fresh', 'TND', 'TN')`;

    await countryConfigService.warmCache();
    app = Fastify();
    await registerPortalBusinessRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await cleanup();
    expect(await merchantProfile()).toEqual(merchantBefore);
    await sql.end();
  });

  it("rejects a country change after activation with country_locked, not invalid_currency", async () => {
    const res = await patch(ORG, CUST, { country: "DE", currency: "TND" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("country_locked");
    expect(await profile(ORG)).toMatchObject({ country: "TN", currency: "TND" });
  });

  it("rejects clearing the country and changing the currency after activation", async () => {
    expect((await patch(ORG, CUST, { country: "" })).json().error).toBe("country_locked");
    const cur = await patch(ORG, CUST, { country: "TN", currency: "EUR" });
    expect(cur.statusCode).toBe(409);
    expect(cur.json().error).toBe("currency_locked");
    expect(await profile(ORG)).toMatchObject({ country: "TN", currency: "TND" });
  });

  it("keeps language, address, legal name and tax fields editable while locked", async () => {
    const res = await patch(ORG, CUST, {
      companyName: "bp-fix1-locked",
      legalName: "BP Fix One SARL",
      country: "TN",
      currency: "TND",
      defaultLanguage: "fr",
      businessAddress: { street: "Rue 2", city: "Sfax", zip: "3000", country: "TN" },
      vatId: "TN-VAT-1",
      taxId: "TN-TAX-1",
    });
    expect(res.statusCode).toBe(200);
    expect(await profile(ORG)).toMatchObject({
      country: "TN",
      currency: "TND",
      legal_name: "BP Fix One SARL",
      default_language: "fr",
      city: "Sfax",
    });
    const body = res.json();
    expect(body.business?.currencyLockedAt).toBeTruthy();
  });

  it("keeps the lock after the device is deactivated and removed", async () => {
    await sql`UPDATE devices SET status = 'inactive' WHERE id = ${DEV}::uuid`;
    expect((await patch(ORG, CUST, { country: "DE", currency: "EUR" })).json().error).toBe("country_locked");
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    const res = await patch(ORG, CUST, { country: "DE", currency: "EUR" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("country_locked");
    const row = await profile(ORG);
    expect(row.currency_locked_at).not.toBeNull();
    expect(row).toMatchObject({ country: "TN", currency: "TND" });
  });

  it("before activation, any ISO 4217 currency is valid for any country (CURRENCY.INTL.1)", async () => {
    const res = await patch(FRESH_ORG, FRESH_CUST, { country: "DE", currency: "EUR" });
    expect(res.statusCode).toBe(200);
    expect(await profile(FRESH_ORG)).toMatchObject({ country: "DE", currency: "EUR", currency_locked_at: null });
    const usd = await patch(FRESH_ORG, FRESH_CUST, { country: "DE", currency: "USD" });
    expect(usd.statusCode).toBe(200);
    expect(await profile(FRESH_ORG)).toMatchObject({ country: "DE", currency: "USD" });
    const jpy = await patch(FRESH_ORG, FRESH_CUST, { currency: "JPY" });
    expect(jpy.statusCode).toBe(200);
    expect(jpy.json().business.suggestedCurrency).toBe("EUR");
    const bad = await patch(FRESH_ORG, FRESH_CUST, { currency: "XYZ" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe("invalid_currency");
    expect(await profile(FRESH_ORG)).toMatchObject({ currency: "JPY" });
  });

  it("a country change keeps an explicit valid currency (country only suggests)", async () => {
    await patch(FRESH_ORG, FRESH_CUST, { country: "DE", currency: "USD" });
    const res = await patch(FRESH_ORG, FRESH_CUST, { country: "TN" });
    expect(res.statusCode).toBe(200);
    expect(await profile(FRESH_ORG)).toMatchObject({ country: "TN", currency: "USD" });
    expect(res.json().business.suggestedCurrency).toBe("TND");
  });

  it("stores a valid IANA timezone, rejects invalid ones and clears with null", async () => {
    const tz = async () =>
      (await sql`SELECT timezone FROM business_profiles WHERE org_id = ${FRESH_ORG}::uuid`)[0]
        ?.timezone ?? null;
    const set = await patch(FRESH_ORG, FRESH_CUST, { timezone: "America/New_York" });
    expect(set.statusCode).toBe(200);
    expect(set.json().business).toMatchObject({
      timezone: "America/New_York",
      reportingTimezone: "America/New_York",
    });
    expect(await tz()).toBe("America/New_York");
    for (const invalid of ["Mars/Base", "+01:00", "Europe/Berlin; DROP TABLE x", "x".repeat(80)]) {
      const bad = await patch(FRESH_ORG, FRESH_CUST, { timezone: invalid });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error).toBe("invalid_timezone");
    }
    expect(await tz()).toBe("America/New_York");
    const cleared = await patch(FRESH_ORG, FRESH_CUST, { timezone: null });
    expect(cleared.json().business).toMatchObject({ timezone: null, reportingTimezone: "Europe/Berlin" });
    expect(await tz()).toBeNull();
  });

  it("the locked organization keeps its currency and the merchant row is untouched", async () => {
    const res = await patch(ORG, CUST, { currency: "EUR" });
    expect(res.statusCode).toBe(409);
    expect(await profile(ORG)).toMatchObject({ country: "TN", currency: "TND" });
  });
});
