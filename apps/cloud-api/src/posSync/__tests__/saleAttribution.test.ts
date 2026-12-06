import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

// Pure verification: the database is never touched (deps are injected).
vi.mock("../../db/client.js", () => ({ db: {} }));
vi.mock("../../config/env.js", () => ({ env: { JWT_SECRET: "synthetic-es1-jwt-secret-for-unit-tests-only" } })); // secret-scan: allow (synthetic unit-test value, not a credential)

import {
  computeSaleAttributionProof,
  normalizeAttributionName,
  parseSaleAttestation,
  saleAttributionProofMessage,
  saleCreatedEventId,
  verifySaleAttribution,
  type SaleAttributionDeps,
} from "../saleAttribution.js";
import {
  createSessionNameProof,
  sessionNameProofFor,
  verifySessionNameProof,
} from "../../lib/employees/employeeSessionNameProof.js";

/** EMP.SALES.1 — verification of the POS sale attestation (no database). */

const ORG = "0e5a0000-0000-4000-8000-0000000000a1";
const OTHER_ORG = "0e5a0000-0000-4000-8000-0000000000b1";
const DEVICE = "0e5a0000-0000-4000-8000-0000000000d1";
const OTHER_DEVICE = "0e5a0000-0000-4000-8000-0000000000d2";
const SESSION = "0e5a0000-0000-4000-8000-0000000000e1";
const EMPLOYEE = "0e5a0000-0000-4000-8000-0000000000f1";
const TOKEN = "synthetic-session-token-es1";
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest("hex");
const SOLD_AT = "2026-12-06T10:00:00.000Z";
const RECEIPT = "es1-local-receipt";
const NOW = new Date("2026-12-06T12:00:00.000Z");

type SessionRow = Awaited<ReturnType<SaleAttributionDeps["findSession"]>>;
type EmployeeRow = Awaited<ReturnType<SaleAttributionDeps["findEmployee"]>>;

function session(overrides: Partial<NonNullable<SessionRow>> = {}): NonNullable<SessionRow> {
  return {
    id: SESSION,
    orgId: ORG,
    employeeId: EMPLOYEE,
    deviceId: DEVICE,
    issuedAt: new Date("2026-12-06T08:00:00.000Z"),
    expiresAt: new Date("2026-12-06T20:00:00.000Z"),
    revokedAt: null,
    tokenHash: TOKEN_HASH,
    ...overrides,
  };
}

function employee(overrides: Partial<NonNullable<EmployeeRow>> = {}): NonNullable<EmployeeRow> {
  return { id: EMPLOYEE, orgId: ORG, displayName: "Ada", deactivatedAt: null, ...overrides };
}

function deps(s: SessionRow = session(), e: EmployeeRow = employee()): SaleAttributionDeps {
  return { findSession: async () => s, findEmployee: async () => e };
}

function sign(input: { displayName?: string; soldAt?: string; receipt?: string; sessionId?: string; tokenHash?: string; nameProof?: string | null } = {}) {
  const displayName = input.displayName ?? "Ada";
  const nameProof =
    input.nameProof === undefined
      ? createSessionNameProof({ sessionId: input.sessionId ?? SESSION, employeeId: EMPLOYEE, displayName })
      : input.nameProof;
  return {
    sessionId: input.sessionId ?? SESSION,
    displayName,
    ...(nameProof ? { nameProof } : {}),
    proof: computeSaleAttributionProof(
      input.tokenHash ?? TOKEN_HASH,
      saleAttributionProofMessage({
        sessionId: input.sessionId ?? SESSION,
        localReceiptId: input.receipt ?? RECEIPT,
        soldAt: input.soldAt ?? SOLD_AT,
        displayName,
      }),
    ),
  };
}

function verify(attestation: unknown, d = deps(), extra: { soldAt?: string; orgId?: string; deviceId?: string } = {}) {
  return verifySaleAttribution(
    {
      auth: { orgId: extra.orgId ?? ORG, deviceId: extra.deviceId ?? DEVICE },
      localReceiptId: RECEIPT,
      soldAt: extra.soldAt ?? SOLD_AT,
      attestation,
      now: NOW,
    },
    d,
  );
}

describe("EMP.SALES.1 sale attribution verification", () => {
  it("verifies a sale signed by the employee session of this device", async () => {
    const result = await verify(sign());
    expect(result).toEqual({
      status: "verified",
      attribution: { employeeId: EMPLOYEE, displayName: "Ada", nameSource: "session_issued", sessionId: SESSION },
    });
  });

  it("matches the POS implementation byte for byte (fixed cross-repo vector)", async () => {
    // Produced by Caisty-Pos src/employees/saleAttestation.js for the same inputs.
    const tokenHash = createHash("sha256").update("synthetic-es1-token").digest("hex");
    const displayName = normalizeAttributionName("  Zaïd\tالبائع  ");
    expect(displayName).toBe("Zaïd البائع");
    expect(
      computeSaleAttributionProof(
        tokenHash,
        saleAttributionProofMessage({
          sessionId: "0e5a1e00-0000-4000-8000-000000000001",
          localReceiptId: "es1-rcpt-vector",
          soldAt: "2026-12-06T10:00:00.000Z",
          displayName,
        }),
      ),
    ).toBe("f07948ccef647da79e9b61c13d85eba467fcce4b1bc9447acd8bfa2f3889c20d");
  });

  it("no attestation → absent (historical / legacy sale stays unknown)", async () => {
    expect(await verify(undefined)).toEqual({ status: "absent" });
    expect(await verify(null)).toEqual({ status: "absent" });
  });

  it("malformed attestations are rejected, never partially trusted", async () => {
    for (const bad of [
      {},
      { sessionId: "not-a-uuid", displayName: "Ada", proof: "a".repeat(64) },
      { sessionId: SESSION, displayName: "", proof: "a".repeat(64) },
      { sessionId: SESSION, displayName: "Ada", proof: "xyz" },
      "Ada",
      [sign()],
    ]) {
      expect((await verify(bad)).status, JSON.stringify(bad)).toBe("rejected");
    }
  });

  it("client-supplied employee ids are ignored: identity comes from the session row", async () => {
    const forged = { ...sign(), employeeId: "0e5a0000-0000-4000-8000-0000000000ff" };
    const result = await verify(forged);
    expect(result.status).toBe("verified");
    if (result.status === "verified") expect(result.attribution.employeeId).toBe(EMPLOYEE);
    expect(parseSaleAttestation(forged)).not.toHaveProperty("employeeId");
  });

  it("rejects a proof made without the session token", async () => {
    const wrongKey = createHash("sha256").update("another-token").digest("hex");
    expect(await verify(sign({ tokenHash: wrongKey }))).toEqual({ status: "rejected", reason: "invalid_proof" });
  });

  it("the proof binds receipt, sale time and name (no replay onto another sale)", async () => {
    expect((await verify(sign({ receipt: "other-receipt" }))).status).toBe("rejected");
    expect((await verify(sign({ soldAt: "2026-12-06T10:00:01.000Z" }))).status).toBe("rejected");
    const renamed = { ...sign(), displayName: "Mallory" };
    expect((await verify(renamed)).status).toBe("rejected");
  });

  it("cross-organization: a session of another organization is rejected", async () => {
    expect(await verify(sign(), deps(session({ orgId: OTHER_ORG })))).toEqual({
      status: "rejected",
      reason: "session_not_for_device",
    });
    expect((await verify(sign(), deps(), { orgId: OTHER_ORG })).status).toBe("rejected");
  });

  it("a session of another device of the same organization is rejected", async () => {
    expect((await verify(sign(), deps(session({ deviceId: OTHER_DEVICE })))).status).toBe("rejected");
    expect((await verify(sign(), deps(), { deviceId: OTHER_DEVICE })).status).toBe("rejected");
  });

  it("unknown session or employee outside the organization is rejected", async () => {
    expect((await verify(sign(), deps(null))).status).toBe("rejected");
    expect(await verify(sign(), deps(session(), employee({ orgId: OTHER_ORG })))).toEqual({
      status: "rejected",
      reason: "employee_not_in_org",
    });
    expect((await verify(sign(), deps(session(), null))).status).toBe("rejected");
  });

  it("offline sale made before expiry / revocation / deactivation keeps its seller when synced later", async () => {
    const ended = session({
      expiresAt: new Date("2026-12-06T10:30:00.000Z"),
      revokedAt: new Date("2026-12-06T10:15:00.000Z"),
    });
    expect((await verify(sign(), deps(ended))).status).toBe("verified");
    const deactivatedLater = employee({ deactivatedAt: new Date("2026-12-06T11:00:00.000Z"), displayName: "Ada Renamed" });
    const result = await verify(sign(), deps(ended, deactivatedLater));
    expect(result.status).toBe("verified");
    if (result.status === "verified") expect(result.attribution.displayName).toBe("Ada");
  });

  it("the end of the session is strict: a sale at or after expiry/revocation is never attributed", async () => {
    expect(await verify(sign(), deps(session({ expiresAt: new Date(SOLD_AT) })))).toEqual({
      status: "rejected",
      reason: "outside_session",
    });
    // One second after revocation, within any clock-skew tolerance: still refused.
    expect((await verify(sign(), deps(session({ revokedAt: new Date("2026-12-06T09:59:59.000Z") })))).status).toBe("rejected");
    expect((await verify(sign(), deps(session({ expiresAt: new Date("2026-12-06T09:59:59.000Z") })))).status).toBe("rejected");
  });

  it("a sale dated at or after the employee's deactivation is refused even if the session was not revoked", async () => {
    for (const at of [SOLD_AT, "2026-12-06T09:00:00.000Z"]) {
      expect(await verify(sign(), deps(session(), employee({ deactivatedAt: new Date(at) })))).toEqual({
        status: "rejected",
        reason: "employee_deactivated",
      });
    }
  });

  it("the device cannot choose the seller name: without a Cloud name proof, Cloud's own name is recorded", async () => {
    const noNameProof = await verify(sign({ displayName: "Boss Mallory", nameProof: null }));
    expect(noNameProof).toEqual({
      status: "verified",
      attribution: { employeeId: EMPLOYEE, displayName: "Ada", nameSource: "cloud_at_sync", sessionId: SESSION },
    });
    // A name proof issued for another name does not transfer.
    const borrowed = createSessionNameProof({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "Ada" });
    const forged = await verify(sign({ displayName: "Boss Mallory", nameProof: borrowed }));
    expect(forged.status === "verified" && forged.attribution).toMatchObject({ displayName: "Ada", nameSource: "cloud_at_sync" });
    // A name proof for another session does not transfer either.
    const otherSession = createSessionNameProof({ sessionId: OTHER_DEVICE, employeeId: EMPLOYEE, displayName: "Boss Mallory" });
    const r3 = await verify(sign({ displayName: "Boss Mallory", nameProof: otherSession }));
    expect(r3.status === "verified" && r3.attribution.displayName).toBe("Ada");
    expect(parseSaleAttestation({ ...sign(), nameProof: "zz" })).not.toHaveProperty("nameProof");
  });

  it("rename after login: the session-issued name is the historical name; it is never rewritten later", async () => {
    const result = await verify(sign(), deps(session(), employee({ displayName: "Ada Renamed" })));
    expect(result).toEqual({
      status: "verified",
      attribution: { employeeId: EMPLOYEE, displayName: "Ada", nameSource: "session_issued", sessionId: SESSION },
    });
  });

  it("name proofs are keyed by the server secret and bound to the normalized name", () => {
    const p = sessionNameProofFor({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "  Ada \t " });
    expect(p).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySessionNameProof({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "Ada", proof: p })).toBe(true);
    expect(verifySessionNameProof({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "Ada", proof: p }, "other-secret")).toBe(false);
    expect(verifySessionNameProof({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "Ada", proof: 42 })).toBe(false);
    expect(sessionNameProofFor({ sessionId: SESSION, employeeId: EMPLOYEE, displayName: "  " })).toBeNull();
  });

  it("a sale outside the session lifetime is rejected", async () => {
    const before = "2026-12-06T07:00:00.000Z"; // > 5 min before issue
    expect((await verify(sign({ soldAt: before }), deps(), { soldAt: before })).status).toBe("rejected");
    const revoked = session({ revokedAt: new Date("2026-12-06T09:00:00.000Z") });
    expect((await verify(sign(), deps(revoked))).status).toBe("rejected");
    const future = "2026-12-06T13:00:00.000Z"; // > 5 min after "now"
    expect((await verify(sign({ soldAt: future }), deps(session({ expiresAt: new Date("2026-12-07T00:00:00Z") })), { soldAt: future })).status).toBe("rejected");
  });

  it("names are normalized identically on both sides", () => {
    expect(normalizeAttributionName(" A\u0000b\n  c ")).toBe("A b c");
    expect(normalizeAttributionName("x".repeat(300))).toHaveLength(255);
    expect(normalizeAttributionName(42)).toBe("");
  });

  it("the created-event id is a deterministic UUID per receipt", () => {
    const a = saleCreatedEventId("0e5a0000-0000-4000-8000-000000000123");
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(saleCreatedEventId("0e5a0000-0000-4000-8000-000000000123")).toBe(a);
    expect(saleCreatedEventId("0e5a0000-0000-4000-8000-000000000124")).not.toBe(a);
  });
});
