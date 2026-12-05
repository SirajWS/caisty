/**
 * EMP.1e — server-side authorization of synced unpaid-order cancellations.
 */

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockInsert: vi.fn(),
  mockUpdate: vi.fn(),
}));

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.mockSelect,
    insert: mocks.mockInsert,
    update: mocks.mockUpdate,
    transaction: async (fn: (tx: typeof mocks) => unknown) =>
      fn({ select: mocks.mockSelect, insert: mocks.mockInsert, update: mocks.mockUpdate } as never),
  },
}));
vi.mock("../../billing/IdempotencyService.js", () => ({
  IdempotencyService: class {
    hash() {
      return "hash";
    }
    async get() {
      return { hit: false };
    }
    async set() {}
  },
}));

import {
  authorizeOrderCancellation,
  computeOrderCancelProof,
  orderCancelProofMessage,
  parseOrderCancelAttestation,
  type OrderCancelDeps,
} from "../orderCancelAuthorization.js";
import { PosSyncService } from "../PosSyncService.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEVICE = "33333333-3333-4333-8333-333333333333";
const OTHER_DEVICE = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";
const EMPLOYEE = "66666666-6666-4666-8666-666666666666";
const LICENSE = "77777777-7777-4777-8777-777777777777";
const ORDER = "local-order-1";
const BEARER = "employee-session-bearer";
const TOKEN_HASH = createHash("sha256").update(BEARER, "utf8").digest("hex");
const auth = { orgId: ORG, customerId: null, deviceId: DEVICE, licenseId: LICENSE };
const NOW = new Date("2026-12-04T12:00:00.000Z");
const CANCELLED_AT = "2026-12-04T11:30:00.000Z";

function attestation(overrides: Partial<{ sessionId: string; cancelledAt: string; orderId: string; key: string }> = {}) {
  const sessionId = overrides.sessionId ?? SESSION;
  const cancelledAt = overrides.cancelledAt ?? CANCELLED_AT;
  const proof = computeOrderCancelProof(
    overrides.key ?? TOKEN_HASH,
    orderCancelProofMessage({ sessionId, localOrderId: overrides.orderId ?? ORDER, cancelledAt }),
  );
  return { sessionId, cancelledAt, proof };
}

function deps(overrides: Partial<{ role: string; status: string; deviceId: string; overrides: { permission: string; effect: "allow" | "deny" }[]; revokedAt: Date | null; employeeOrg: string }> = {}): OrderCancelDeps & { recorded: unknown[] } {
  const recorded: unknown[] = [];
  return {
    recorded,
    findSession: vi.fn(async (id: string) =>
      id === SESSION
        ? {
            id: SESSION,
            orgId: ORG,
            employeeId: EMPLOYEE,
            deviceId: overrides.deviceId ?? DEVICE,
            issuedAt: new Date("2026-12-04T11:00:00.000Z"),
            expiresAt: new Date("2026-12-04T19:00:00.000Z"),
            revokedAt: overrides.revokedAt ?? null,
            tokenHash: TOKEN_HASH,
          }
        : null,
    ),
    findEmployee: vi.fn(async () => ({
      id: EMPLOYEE,
      orgId: overrides.employeeOrg ?? ORG,
      role: overrides.role ?? "MANAGER",
      status: overrides.status ?? "active",
    })),
    listOverrides: vi.fn(async () => overrides.overrides ?? []),
    recordCancellation: vi.fn(async (input) => {
      recorded.push(input);
    }),
  };
}

describe("EMP.1e authorizeOrderCancellation", () => {
  const run = (att: unknown, d: OrderCancelDeps) =>
    authorizeOrderCancellation(
      { auth, localOrderId: ORDER, attestation: parseOrderCancelAttestation(att), now: NOW },
      d,
    );

  it("accepts a MANAGER session of this device; identity comes from the Cloud session", async () => {
    const result = await run({ ...attestation(), employeeId: "spoofed" }, deps());
    expect(result).toEqual({ ok: true, employeeId: EMPLOYEE, sessionId: SESSION, cancelledAt: CANCELLED_AT });
  });

  it("requires an attestation", async () => {
    const result = await run(undefined, deps());
    expect(result).toMatchObject({ ok: false, code: "CANCEL_AUTHORIZATION_REQUIRED" });
  });

  it("rejects a CASHIER (no orders.cancel_unpaid) and a revoked override", async () => {
    expect(await run(attestation(), deps({ role: "CASHIER" }))).toMatchObject({ ok: false, code: "CANCEL_NOT_AUTHORIZED" });
    expect(
      await run(attestation(), deps({ overrides: [{ permission: "orders.cancel_unpaid", effect: "deny" }] })),
    ).toMatchObject({ ok: false, code: "CANCEL_NOT_AUTHORIZED" });
  });

  it("rejects a session of another device or a deactivated employee", async () => {
    expect(await run(attestation(), deps({ deviceId: OTHER_DEVICE }))).toMatchObject({ ok: false });
    expect(await run(attestation(), deps({ status: "inactive" }))).toMatchObject({ ok: false });
    expect(await run(attestation(), deps({ employeeOrg: "99999999-9999-4999-8999-999999999999" }))).toMatchObject({ ok: false });
  });

  it("rejects a forged proof, a proof for another order and an unknown session", async () => {
    expect(await run(attestation({ key: "0".repeat(64) }), deps())).toMatchObject({ ok: false, code: "CANCEL_NOT_AUTHORIZED" });
    expect(await run(attestation({ orderId: "other-order" }), deps())).toMatchObject({ ok: false });
    expect(
      await run(attestation({ sessionId: "88888888-8888-4888-8888-888888888888" }), deps()),
    ).toMatchObject({ ok: false });
  });

  it("accepts an offline cancellation synced after logout, but not one made after logout", async () => {
    const loggedOut = deps({ revokedAt: new Date("2026-12-04T11:45:00.000Z") });
    expect(await run(attestation(), loggedOut)).toMatchObject({ ok: true });
    expect(
      await run(attestation({ cancelledAt: "2026-12-04T11:55:00.000Z" }), loggedOut),
    ).toMatchObject({ ok: false });
    expect(
      await run(attestation({ cancelledAt: "2026-12-04T13:00:00.000Z" }), deps()),
    ).toMatchObject({ ok: false });
  });
});

describe("EMP.1e order sync enforcement", () => {
  const service = new PosSyncService() as PosSyncService & {
    upsertOrder: (
      payload: Record<string, unknown>,
      authCtx: typeof auth,
      batchId: string,
      businessCurrency: string | null,
    ) => Promise<{ status: string; code?: string }>;
  };

  function existingOrder(row: Record<string, unknown> | null, changedRows = 1) {
    mocks.mockSelect.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(row ? [row] : []),
    });
    // `where` is awaitable (plain update) and has `returning` (conditional cancel).
    const whereResult = Object.assign(Promise.resolve(undefined), {
      returning: vi.fn().mockResolvedValue(Array.from({ length: changedRows }, () => ({ id: "o1" }))),
    });
    const update = { set: vi.fn().mockReturnThis(), where: vi.fn().mockReturnValue(whereResult) };
    mocks.mockUpdate.mockReturnValue(update);
    return update;
  }

  const payload = (extra: Record<string, unknown> = {}) => ({
    localOrderId: ORDER,
    status: "cancelled",
    paymentStatus: "pending",
    totalCents: 1200,
    currency: "EUR",
    soldAt: "2026-12-04T11:00:00.000Z",
    ...extra,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses an unattested cancellation and leaves the order unchanged", async () => {
    const update = existingOrder({ status: "accepted", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    service.orderCancelDeps = deps();
    const result = await service.upsertOrder(payload(), auth, "batch-1", "EUR");
    expect(result).toMatchObject({ status: "failed", code: "CANCEL_AUTHORIZATION_REQUIRED" });
    expect(update.set).not.toHaveBeenCalled();
  });

  it("applies an authorized cancellation and records the employee", async () => {
    const update = existingOrder({ status: "accepted", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    const d = deps();
    service.orderCancelDeps = d;
    const result = await service.upsertOrder(
      payload({ cancellation: parseOrderCancelAttestation(attestation()) }),
      auth,
      "batch-1",
      "EUR",
    );
    expect(result.status).toBe("accepted");
    expect(update.set).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(d.recorded).toEqual([
      {
        orgId: ORG,
        licenseId: LICENSE,
        deviceId: DEVICE,
        orderDeviceId: DEVICE,
        localOrderId: ORDER,
        employeeId: EMPLOYEE,
        sessionId: SESSION,
        cancelledAt: CANCELLED_AT,
      },
    ]);
  });

  it("refuses to cancel a paid order", async () => {
    const update = existingOrder({ status: "ready", paymentStatus: "paid", totalCents: 1200, currency: "EUR" });
    service.orderCancelDeps = deps();
    const result = await service.upsertOrder(
      payload({ cancellation: parseOrderCancelAttestation(attestation()) }),
      auth,
      "batch-1",
      "EUR",
    );
    expect(result).toMatchObject({ status: "failed", code: "CANCEL_PAID_ORDER" });
    expect(update.set).not.toHaveBeenCalled();
  });

  it("re-syncing an already cancelled order stays idempotent (no new check, no new audit)", async () => {
    const update = existingOrder({ status: "cancelled", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    const d = deps();
    service.orderCancelDeps = d;
    const result = await service.upsertOrder(payload(), auth, "batch-1", "EUR");
    expect(result.status).toBe("accepted");
    expect(update.set).toHaveBeenCalled();
    expect(d.findSession).not.toHaveBeenCalled();
    expect(d.recorded).toHaveLength(0);
  });

  it("non-cancel status updates need no attestation", async () => {
    existingOrder({ status: "new", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    const d = deps();
    service.orderCancelDeps = d;
    const result = await service.upsertOrder(payload({ status: "accepted" }), auth, "batch-1", "EUR");
    expect(result.status).toBe("accepted");
    expect(d.findSession).not.toHaveBeenCalled();
  });
});

describe("EMP.1e.FIX.1 known order events and atomic cancellation (unit)", () => {
  const service = new PosSyncService() as PosSyncService & {
    upsertOrder: (
      payload: Record<string, unknown>,
      authCtx: typeof auth,
      batchId: string,
      businessCurrency: string | null,
      options?: { knownEvent?: boolean },
    ) => Promise<{ status: string; code?: string }>;
  };
  function existing(row: Record<string, unknown>, changedRows = 1) {
    mocks.mockSelect.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([row]),
    });
    const whereResult = Object.assign(Promise.resolve(undefined), {
      returning: vi.fn().mockResolvedValue(Array.from({ length: changedRows }, () => ({ id: "o1" }))),
    });
    const update = { set: vi.fn().mockReturnThis(), where: vi.fn().mockReturnValue(whereResult) };
    mocks.mockUpdate.mockReturnValue(update);
    return update;
  }
  const payload = (extra: Record<string, unknown> = {}) => ({
    localOrderId: ORDER,
    status: "accepted",
    paymentStatus: "pending",
    totalCents: 1200,
    currency: "EUR",
    soldAt: "2026-12-04T11:00:00.000Z",
    ...extra,
  });
  const known = { knownEvent: true };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("applies a later status carried by a known event", async () => {
    const update = existing({ status: "new", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    const r = await service.upsertOrder(payload(), auth, "b", "EUR", known);
    expect(r.status).toBe("accepted");
    expect(update.set).toHaveBeenCalledWith(expect.objectContaining({ status: "accepted" }));
  });

  it("reports duplicate and writes nothing for a stale or unchanged known event", async () => {
    const update = existing({ status: "ready", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    expect((await service.upsertOrder(payload(), auth, "b", "EUR", known)).status).toBe("duplicate");
    expect((await service.upsertOrder(payload({ status: "ready" }), auth, "b", "EUR", known)).status).toBe("duplicate");
    expect(update.set).not.toHaveBeenCalled();
  });

  it("never reopens a cancelled order from a stale known event", async () => {
    const update = existing({ status: "cancelled", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    const r = await service.upsertOrder(payload({ status: "new" }), auth, "b", "EUR", known);
    expect(r.status).toBe("duplicate");
    expect(update.set).not.toHaveBeenCalled();
  });

  it("keeps amount and currency conflicts on known events", async () => {
    existing({ status: "new", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    expect(await service.upsertOrder(payload({ totalCents: 1300 }), auth, "b", "EUR", known)).toMatchObject({
      status: "failed",
    });
    expect(await service.upsertOrder(payload({ currency: "TND" }), auth, "b", "EUR", known)).toMatchObject({
      status: "failed",
    });
  });

  it("refuses to cancel a completed or delivered order", async () => {
    const update = existing({ status: "delivered", paymentStatus: "pending", totalCents: 1200, currency: "EUR" });
    service.orderCancelDeps = deps();
    const r = await service.upsertOrder(
      payload({ status: "cancelled", cancellation: parseOrderCancelAttestation(attestation()) }),
      auth,
      "b",
      "EUR",
      known,
    );
    expect(r).toMatchObject({ status: "failed", code: "CANCEL_COMPLETED_ORDER" });
    expect(update.set).not.toHaveBeenCalled();
  });

  it("records the audit in the same transaction and skips it when the conditional update changed nothing", async () => {
    existing({ status: "accepted", paymentStatus: "pending", totalCents: 1200, currency: "EUR" }, 0);
    const d = deps();
    service.orderCancelDeps = d;
    const r = await service.upsertOrder(
      payload({ status: "cancelled", cancellation: parseOrderCancelAttestation(attestation()) }),
      auth,
      "b",
      "EUR",
      known,
    );
    expect(r.status).toBe("duplicate");
    expect(d.recorded).toHaveLength(0);

    existing({ status: "accepted", paymentStatus: "pending", totalCents: 1200, currency: "EUR" }, 1);
    const d2 = deps();
    service.orderCancelDeps = d2;
    const r2 = await service.upsertOrder(
      payload({ status: "cancelled", cancellation: parseOrderCancelAttestation(attestation()) }),
      auth,
      "b",
      "EUR",
      known,
    );
    expect(r2.status).toBe("accepted");
    expect(d2.recorded).toHaveLength(1);
    // the audit insert received the transaction executor
    expect((d2.recordCancellation as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBeDefined();
  });
});
