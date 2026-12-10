// WAVE2-B — read-only payment-method correction audit route (mocked DB).
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerPaymentCorrectionAuditRoutes } from "../payment-corrections-audit.js";
import { projectPaymentCorrectionEvent } from "../../lib/paymentCorrectionAudit.js";

const ORG = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({ superadmin: vi.fn(), list: vi.fn() }));

vi.mock("../../lib/platformAdminAuth.js", () => ({
  assertPlatformSuperadmin: async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    const ok = mocks.superadmin();
    if (!ok) reply.code(403).send({ ok: false, error: "forbidden" });
    return ok;
  },
}));
vi.mock("../../lib/paymentCorrectionAudit.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/paymentCorrectionAudit.js")>();
  return { ...actual, listPaymentCorrectionAudit: mocks.list };
});
vi.mock("../../db/client.js", () => ({ db: {} }));

let app: ReturnType<typeof Fastify>;
beforeAll(async () => {
  app = Fastify();
  await registerPaymentCorrectionAuditRoutes(app);
  await app.ready();
});
afterAll(async () => app.close());
beforeEach(() => {
  mocks.superadmin.mockReturnValue(true);
  mocks.list.mockReset().mockResolvedValue([]);
});

describe("GET /admin/orgs/:orgId/payment-corrections", () => {
  it("superadmin only", async () => {
    mocks.superadmin.mockReturnValue(false);
    expect((await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/payment-corrections` })).statusCode).toBe(403);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("rejects a malformed org id", async () => {
    const res = await app.inject({ method: "GET", url: "/admin/orgs/not-a-uuid/payment-corrections" });
    expect(res.statusCode).toBe(400);
  });

  it("returns the trail without caching and caps the limit in the library", async () => {
    mocks.list.mockResolvedValue([{ eventId: "e1" }]);
    const res = await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/payment-corrections?limit=25` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ ok: true, items: [{ eventId: "e1" }] });
    expect(mocks.list).toHaveBeenCalledWith(ORG, 25);
  });

  it("is read-only: no write methods exist", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const res = await app.inject({ method, url: `/admin/orgs/${ORG}/payment-corrections`, payload: {} });
      expect(res.statusCode).toBe(404);
    }
  });
});

describe("projectPaymentCorrectionEvent", () => {
  it("whitelists audit fields and ignores unknown or sensitive metadata", () => {
    const item = projectPaymentCorrectionEvent({
      id: "ev1",
      createdAt: new Date("2026-12-09T10:00:00Z"),
      metadata: {
        correctionId: "c1",
        paymentId: "p1",
        localOrderId: "o1",
        deviceId: "d1",
        previousMethod: "cash",
        newMethod: "card",
        amountCents: 7000,
        currency: "TND",
        correctedAt: "2026-12-09T09:59:00Z",
        reasonCode: "wrong_method",
        actorType: "employee",
        actorName: "Manager",
        sessionId: "SECRET-SESSION",
        syncBatchId: "b1",
      },
    });
    expect(item).toMatchObject({
      eventId: "ev1",
      occurredAt: "2026-12-09T10:00:00.000Z",
      previousMethod: "cash",
      newMethod: "card",
      amountMinor: 7000,
      currency: "TND",
      actorName: "Manager",
    });
    expect(JSON.stringify(item)).not.toContain("SECRET-SESSION");
  });

  it("tolerates empty metadata", () => {
    const item = projectPaymentCorrectionEvent({ id: "e", createdAt: "2026-12-09T10:00:00Z", metadata: null });
    expect(item.previousMethod).toBeNull();
    expect(item.amountMinor).toBeNull();
  });
});
