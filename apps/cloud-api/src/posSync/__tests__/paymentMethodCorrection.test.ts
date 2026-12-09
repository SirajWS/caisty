import { createHash, createHmac, randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("../../db/client.js", () => ({ db: {} }));

import {
  decidePaymentMethodCorrection,
  parsePaymentMethodCorrectionPayload,
  paymentMethodCorrectionProofMessage,
  verifyCorrectionActor,
  type CorrectionState,
} from "../paymentMethodCorrection.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";
import type { PosSyncPaymentMethodCorrectionPayload } from "../types.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEVICE = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const EMPLOYEE = "55555555-5555-4555-8555-555555555555";

function basePayload(
  overrides: Partial<PosSyncPaymentMethodCorrectionPayload> = {},
): PosSyncPaymentMethodCorrectionPayload {
  return {
    localPaymentId: "ord-1-provider-payment",
    localOrderId: "ord-1",
    previousMethod: "cash",
    newMethod: "card",
    amountCents: 1200,
    currency: "EUR",
    correctedAt: "2026-12-09T10:00:00.000Z",
    reasonCode: "pos_method_change",
    ...overrides,
  };
}

function state(overrides: Partial<CorrectionState> = {}): CorrectionState {
  return {
    payment: {
      id: "p1",
      localOrderId: "ord-1",
      localReceiptId: null,
      method: "cash",
      amountCents: 1200,
      currency: "EUR",
    },
    alreadyRecorded: false,
    orderCancelled: false,
    receiptRefundedOrVoided: false,
    ...overrides,
  };
}

describe("PROVIDER.PAYMENT.METHOD.SYNC.1 payload validation", () => {
  it("accepts a cash -> card correction and normalizes methods / currency", () => {
    const parsed = parsePaymentMethodCorrectionPayload({
      ...basePayload(),
      previousMethod: " CASH ",
      newMethod: "Card",
      currency: "eur",
    });
    expect(parsed).toEqual({ ok: true, payload: basePayload() });
  });

  it.each([
    [{ previousMethod: "cash", newMethod: "cash" }, /differ/],
    [{ newMethod: "voucher" }, /cash or card/],
    [{ previousMethod: "platform_card" }, /cash or card/],
    [{ amountCents: 12.5 }, /integer/],
    [{ correctedAt: "yesterday" }, /ISO/],
    [{ reasonCode: "" }, /reasonCode/],
    [{ localPaymentId: "" }, /localPaymentId/],
    [{ localOrderId: "" }, /localOrderId/],
    [{ correctedBy: { sessionId: "nope", proof: "x" } }, /correctedBy/],
  ])("rejects %j", (patch, message) => {
    const parsed = parsePaymentMethodCorrectionPayload({ ...basePayload(), ...patch });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(message);
  });

  it("is a known sync event type (validated payload, no ingest error)", () => {
    const eventId = randomUUID();
    const result = validateSyncBatchRequest({
      deviceId: DEVICE,
      licenseKey: "TEST-KEY",
      batch: { batchId: randomUUID() },
      events: [{ eventId, type: "payment_method_correction", payload: basePayload() }],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]).toEqual({
        eventId,
        type: "payment_method_correction",
        payload: basePayload(),
      });
    }
  });

  it("an invalid correction payload becomes a per-event ingest error", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE,
      licenseKey: "TEST-KEY",
      batch: { batchId: randomUUID() },
      events: [
        {
          eventId: randomUUID(),
          type: "payment_method_correction",
          payload: { ...basePayload(), newMethod: "cash" },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.request.events[0].ingestError?.code).toBe("invalid_payload");
  });
});

describe("PROVIDER.PAYMENT.METHOD.SYNC.1 decision", () => {
  it("applies when the recorded method is the previous method", () => {
    expect(decidePaymentMethodCorrection(basePayload(), "EUR", state())).toEqual({
      kind: "apply",
      previousMethodRaw: "cash",
    });
  });

  it("is idempotent: a recorded correction id is a duplicate", () => {
    expect(
      decidePaymentMethodCorrection(basePayload(), "EUR", state({ alreadyRecorded: true })),
    ).toEqual({ kind: "duplicate", reason: "already_recorded" });
  });

  it("changes nothing when the new method is already recorded", () => {
    const s = state();
    s.payment!.method = "card";
    expect(decidePaymentMethodCorrection(basePayload(), "EUR", s)).toEqual({
      kind: "duplicate",
      reason: "already_in_effect",
    });
  });

  it.each([
    ["payment_not_found", state({ payment: null })],
    ["correction_payment_mismatch", (() => { const s = state(); s.payment!.localOrderId = "other"; return s; })()],
    ["correction_receipt_linked", (() => { const s = state(); s.payment!.localReceiptId = "r1"; return s; })()],
    ["correction_amount_mismatch", (() => { const s = state(); s.payment!.amountCents = 1199; return s; })()],
    ["correction_amount_mismatch", (() => { const s = state(); s.payment!.currency = "USD"; return s; })()],
    ["correction_receipt_refunded", state({ receiptRefundedOrVoided: true })],
    ["correction_order_cancelled", state({ orderCancelled: true })],
    ["correction_method_conflict", (() => { const s = state(); s.payment!.method = "unknown"; return s; })()],
  ])("rejects with %s", (code, s) => {
    const decision = decidePaymentMethodCorrection(basePayload(), "EUR", s);
    expect(decision).toMatchObject({ kind: "failed", code });
  });
});

describe("PROVIDER.PAYMENT.METHOD.SYNC.1 actor attestation", () => {
  const bearer = "test-only-employee-bearer";
  const tokenHash = createHash("sha256").update(bearer).digest("hex");
  const correctionId = randomUUID();

  function deps(overrides: { deactivatedAt?: Date | null; orgId?: string; deviceId?: string } = {}) {
    return {
      findSession: vi.fn(async () => ({
        id: SESSION,
        orgId: overrides.orgId ?? ORG,
        employeeId: EMPLOYEE,
        deviceId: overrides.deviceId ?? DEVICE,
        issuedAt: new Date("2026-12-09T08:00:00.000Z"),
        expiresAt: new Date("2026-12-09T20:00:00.000Z"),
        revokedAt: null,
        tokenHash,
      })),
      findEmployee: vi.fn(async () => ({
        id: EMPLOYEE,
        orgId: ORG,
        displayName: "Test Cashier",
        deactivatedAt: overrides.deactivatedAt ?? null,
      })),
    };
  }

  function signed(payload = basePayload()) {
    const proof = createHmac("sha256", tokenHash)
      .update(
        paymentMethodCorrectionProofMessage({
          sessionId: SESSION,
          correctionId,
          localPaymentId: payload.localPaymentId,
          previousMethod: payload.previousMethod,
          newMethod: payload.newMethod,
          correctedAt: payload.correctedAt,
        }),
      )
      .digest("hex");
    return { ...payload, correctedBy: { sessionId: SESSION, proof } };
  }

  const auth = { orgId: ORG, deviceId: DEVICE };
  const now = new Date("2026-12-09T10:01:00.000Z");

  it("without attestation the authenticated device is the actor", async () => {
    const result = await verifyCorrectionActor({ auth, correctionId, payload: basePayload(), now }, deps());
    expect(result).toEqual({ ok: true, actor: { actorType: "device", deviceId: DEVICE } });
  });

  it("records the verified employee from the Cloud session", async () => {
    const result = await verifyCorrectionActor({ auth, correctionId, payload: signed(), now }, deps());
    expect(result).toEqual({
      ok: true,
      actor: { actorType: "employee", employeeId: EMPLOYEE, displayName: "Test Cashier", sessionId: SESSION },
    });
  });

  it("a proof is bound to the correction: other methods or ids fail", async () => {
    const tampered = { ...signed(), newMethod: "cash" as const, previousMethod: "card" as const };
    expect(await verifyCorrectionActor({ auth, correctionId, payload: tampered, now }, deps())).toEqual({
      ok: false,
      reason: "invalid_proof",
    });
    expect(
      await verifyCorrectionActor({ auth, correctionId: randomUUID(), payload: signed(), now }, deps()),
    ).toEqual({ ok: false, reason: "invalid_proof" });
  });

  it("rejects a session of another device and a deactivated employee", async () => {
    expect(
      await verifyCorrectionActor({ auth, correctionId, payload: signed(), now }, deps({ deviceId: randomUUID() })),
    ).toEqual({ ok: false, reason: "session_not_for_device" });
    expect(
      await verifyCorrectionActor(
        { auth, correctionId, payload: signed(), now },
        deps({ deactivatedAt: new Date("2026-12-09T09:00:00.000Z") }),
      ),
    ).toEqual({ ok: false, reason: "employee_deactivated" });
  });

  it("rejects a correction dated outside the session", async () => {
    const late = signed(basePayload({ correctedAt: "2026-12-09T21:00:00.000Z" }));
    expect(
      await verifyCorrectionActor({ auth, correctionId, payload: late, now: new Date("2026-12-09T21:01:00.000Z") }, deps()),
    ).toEqual({ ok: false, reason: "outside_session" });
  });
});
