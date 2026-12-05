// OPS.LOG.1 — log redaction. All credentials below are synthetic.
import { Writable } from "node:stream";

import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import {
  buildSecureLoggerOptions,
  REDACTED,
  sanitizeText,
  sanitizeUrl,
  sanitizeValue,
} from "../logSanitizer.js";

const LICENSE = "SYNT-ABCD-EFGH-JKLM";
const LEGACY_LICENSE = "SYNT-A2B-CDEFGHJK-L";
const JWT =
  "eyJhbGciOiJIUzI1NiJ9.eyJzeW50aGV0aWMiOnRydWV9.c3ludGhldGljLXNpZ25hdHVyZQ";
const PIN = "4826";
const PASSWORD = "synthetic-Passw0rd!";
const DEVICE = "11111111-2222-4333-8444-555555555555";

describe("sanitizeText / sanitizeUrl", () => {
  it("redacts credential query parameters and keeps others", () => {
    const out = sanitizeUrl(
      `/pos/catalog?deviceId=${DEVICE}&licenseKey=${LICENSE}&limit=5`,
    )!;
    expect(out).toBe(`/pos/catalog?deviceId=${DEVICE}&licenseKey=${REDACTED}&limit=5`);
    expect(sanitizeUrl(`/x?token=${JWT}&code=abc123&state=login`)).toBe(
      `/x?token=${REDACTED}&code=${REDACTED}&state=login`,
    );
    expect(sanitizeUrl(`/x?LicenseKey=${LICENSE}`)).not.toContain(LICENSE);
  });

  it("redacts JWTs, bearer tokens, URL passwords and license-key shapes in free text", () => {
    // Synthetic user/password, assembled at runtime so no URL literal sits in the source.
    const dbUrl = ["postgres://synthetic_user", "s3cr3t-value@host:5432/db"].join(":");
    const text = `auth Bearer ${JWT} jwt=${JWT} db ${dbUrl} key ${LICENSE} legacy ${LEGACY_LICENSE}`;
    const out = sanitizeText(text);
    expect(out).not.toContain(JWT);
    expect(out).not.toContain("s3cr3t-value");
    expect(out).not.toContain(LICENSE);
    expect(out).not.toContain(LEGACY_LICENSE);
    expect(out).toContain("postgres://synthetic_user:[redacted]@host:5432/db");
  });

  it("keeps diagnostics: uuids, station codes, error codes, routes", () => {
    const text = `device ${DEVICE} station K19-0001 code DEVICE_ORG_MISMATCH route /pos/receipts/:receiptId/refundable`;
    expect(sanitizeText(text)).toBe(text);
  });
});

describe("sanitizeValue", () => {
  it("redacts sensitive keys at any depth and keeps diagnostic fields", () => {
    const out = sanitizeValue({
      reqId: "req-1",
      statusCode: 401,
      code: "invalid_license",
      body: { pin: PIN, licenseKey: LICENSE, deviceId: DEVICE, nested: { password: PASSWORD } },
      headers: { authorization: `Bearer ${JWT}`, "x-license-key": LICENSE, cookie: "sid=1" },
      resetLink: `https://admin.example/reset-password?token=${JWT}`,
    }) as Record<string, any>;
    const json = JSON.stringify(out);
    for (const secret of [PIN, LICENSE, JWT, PASSWORD]) expect(json).not.toContain(secret);
    expect(out.reqId).toBe("req-1");
    expect(out.statusCode).toBe(401);
    expect(out.code).toBe("invalid_license");
    expect(out.body.deviceId).toBe(DEVICE);
  });

  it("sanitizes errors (message, stack, own props) and handles cycles", () => {
    const err = Object.assign(new Error(`license ${LICENSE} rejected for ${JWT}`), {
      code: "E_SYNTH",
      licenseKey: LICENSE,
    });
    const cyclic: Record<string, unknown> = { err };
    cyclic.self = cyclic;
    const out = sanitizeValue(cyclic) as Record<string, any>;
    const json = JSON.stringify(out);
    expect(json).not.toContain(LICENSE);
    expect(json).not.toContain(JWT);
    expect(out.err.code).toBe("E_SYNTH");
    expect(out.self).toBe("[circular]");
  });
});

describe("Fastify logger end-to-end (synthetic credentials)", () => {
  async function buildApp() {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const app = Fastify({ logger: { ...buildSecureLoggerOptions(), stream } });
    app.post("/pos/employees/login", async (request, reply) => {
      request.log.info({ body: request.body, headers: request.headers }, "login attempt");
      reply.code(401);
      return { ok: false, code: "INVALID_PIN" };
    });
    app.get("/pos/catalog", async (request) => {
      request.log.warn(`legacy call ${request.url}`);
      throw Object.assign(new Error(`bad key ${LICENSE} token ${JWT}`), { statusCode: 403 });
    });
    await app.ready();
    return { app, lines };
  }

  it("never writes credentials, keeps request id, route, status and response time", async () => {
    const { app, lines } = await buildApp();
    await app.inject({
      method: "POST",
      url: `/pos/employees/login?licenseKey=${LICENSE}`,
      headers: { authorization: `Bearer ${JWT}`, "x-license-key": LICENSE, "x-device-id": DEVICE },
      payload: { deviceId: DEVICE, licenseKey: LICENSE, pin: PIN, password: PASSWORD },
    });
    await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE}&licenseKey=${LICENSE}`,
      headers: { authorization: `Bearer ${JWT}` },
    });
    await app.close();

    const all = lines.join("");
    for (const secret of [LICENSE, JWT, PIN, PASSWORD]) expect(all).not.toContain(secret);

    const parsed = lines.map((l) => JSON.parse(l));
    const completed = parsed.filter((l) => l.msg === "request completed");
    expect(completed).toHaveLength(2);
    for (const l of completed) {
      expect(l.reqId).toBeTruthy();
      expect(typeof l.responseTime).toBe("number");
      expect([401, 403]).toContain(l.res.statusCode);
    }
    const incoming = parsed.filter((l) => l.msg === "incoming request");
    expect(incoming.map((l) => l.req.url)).toEqual([
      `/pos/employees/login?licenseKey=${REDACTED}`,
      `/pos/catalog?deviceId=${DEVICE}&licenseKey=${REDACTED}`,
    ]);
    expect(incoming[0].req.headers).toBeUndefined();
  });
});
