import type { FastifyInstance } from "fastify";

import { authorizeEmployeeSession } from "../lib/employees/employeeAuthMiddleware.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
  createEmployeeLoginDeps,
} from "../lib/employees/employeeSessionStore.js";
import { confirmEmployeePin } from "../lib/employees/employeePinConfirm.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";
import {
  getCorrectionDocumentByEventId,
  listCorrectionDocumentsForReceipt,
} from "../lib/correctionReceiptDocumentService.js";
import { executePosLineRefund, getPosRefundable } from "../lib/posRefundService.js";
import { loadOrgFinancialGates, refundEventAlreadyRecorded } from "../lib/financialGates.js";
import {
  loadReceiptByIdentity,
  publicReceiptIdentity,
} from "../lib/receiptIdentity.js";
import { loadReceiptSnapshotByIdentity } from "../lib/receiptSnapshot.js";
import {
  fetchPosReceiptHistoryPage,
  PosReceiptHistoryQueryError,
} from "../lib/posReceiptHistory.js";

type DeviceBody = {
  deviceId?: string;
  licenseKey?: string;
};

async function requirePosDevice(
  input: { deviceId?: string; licenseKey?: string },
  reply: { code: (n: number) => unknown },
  allowExpired = false,
) {
  const auth = await authenticatePosDevice({
    deviceId: input.deviceId,
    licenseKey: input.licenseKey,
    ...(allowExpired ? { allowExpired } : {}),
  });
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { ok: false as const, failure: formatPosDeviceAuthFailure(auth) };
  }
  return { ok: true as const, auth: auth.context };
}

/** OPS.LOG.1 — query/header routes: headers first, conflicts rejected. */
async function requirePosDeviceFromRequest(
  request: Parameters<typeof authenticatePosDeviceRequest>[0],
  reply: { code: (n: number) => unknown },
  allowExpired = false,
) {
  const auth = await authenticatePosDeviceRequest(request, allowExpired);
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { ok: false as const, failure: formatPosDeviceAuthFailure(auth) };
  }
  return { ok: true as const, auth: auth.context };
}

/** EMP.1e — the employee session of the signed-in cashier. */
export const EMPLOYEE_SESSION_HEADER = "x-employee-session";

function extractEmployeeSessionToken(headers: Record<string, unknown>): string | null {
  const raw = headers[EMPLOYEE_SESSION_HEADER];
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  return value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() || null : value;
}

export async function registerPosRefundRoutes(app: FastifyInstance) {
  const employeeAuthDeps = createEmployeeAuthMiddlewareDeps(assertDeviceAlreadyAuthenticated);
  const pinConfirmDeps = createEmployeeLoginDeps();
  /**
   * REFUND.4d — organization-scoped historical receipt search.
   * Registered before /pos/receipts/:receiptId/* so "history" is not treated as an id.
   */
  app.get("/pos/receipts/history", async (request, reply) => {
    const auth = await requirePosDeviceFromRequest(request, reply, true);
    if (!auth.ok) return auth.failure;

    const query = (request.query || {}) as DeviceBody & {
      from?: string;
      to?: string;
      period?: string;
      search?: string;
      status?: string;
      paymentMethod?: string;
      originDeviceId?: string;
      stationCode?: string;
      employeeId?: string;
      page?: string;
      pageSize?: string;
      sort?: string;
    };

    try {
      return await fetchPosReceiptHistoryPage({
        orgId: auth.auth.orgId,
        from: query.from,
        to: query.to,
        period: query.period,
        search: query.search,
        status: query.status,
        paymentMethod: query.paymentMethod,
        originDeviceId: query.originDeviceId,
        stationCode: query.stationCode,
        employeeId: query.employeeId,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
      });
    } catch (err: unknown) {
      if (err instanceof PosReceiptHistoryQueryError) {
        reply.code(err.statusCode);
        return { ok: false, code: err.code, message: err.message };
      }
      request.log.error({ err }, "GET /pos/receipts/history failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.post("/pos/receipts/identity", async (request, reply) => {
    const body = (request.body || {}) as DeviceBody & {
      localReceiptId?: unknown;
      receiptId?: unknown;
      cloudReceiptId?: unknown;
    };
    const auth = await requirePosDevice(body, reply, true);
    if (!auth.ok) return auth.failure;

    const receiptId = String(
      body.receiptId || body.cloudReceiptId || body.localReceiptId || "",
    ).trim();
    if (!receiptId) {
      reply.code(400);
      return {
        ok: false,
        code: "invalid_payload",
        message: "receiptId or localReceiptId is required.",
      };
    }

    try {
      const resolved = await loadReceiptByIdentity(
        auth.auth.orgId,
        receiptId,
        auth.auth.deviceId,
      );
      if (!resolved.ok) {
        reply.code(resolved.statusCode);
        return { ok: false, code: resolved.code, message: resolved.message };
      }
      const detailed = await loadReceiptSnapshotByIdentity(
        auth.auth.orgId,
        resolved.receipt.id,
        auth.auth.deviceId,
      );
      return {
        ok: true,
        identity: publicReceiptIdentity(resolved.receipt),
        snapshot: detailed.ok ? detailed.snapshot : undefined,
      };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /pos/receipts/identity failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.get("/pos/receipts/:receiptId/snapshot", async (request, reply) => {
    const query = (request.query || {}) as DeviceBody;
    const params = request.params as { receiptId: string };
    const auth = await requirePosDeviceFromRequest(request, reply, true);
    if (!auth.ok) return auth.failure;

    try {
      const resolved = await loadReceiptSnapshotByIdentity(
        auth.auth.orgId,
        params.receiptId,
        auth.auth.deviceId,
      );
      if (!resolved.ok) {
        reply.code(resolved.statusCode);
        return { ok: false, code: resolved.code, message: resolved.message };
      }
      return { ok: true, snapshot: resolved.snapshot };
    } catch (err: unknown) {
      request.log.error({ err }, "GET /pos/receipts/:receiptId/snapshot failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.get("/pos/receipts/:receiptId/corrections", async (request, reply) => {
    const query = (request.query || {}) as DeviceBody & {
      limit?: unknown;
      offset?: unknown;
    };
    const params = request.params as { receiptId: string };
    const auth = await requirePosDeviceFromRequest(request, reply, true);
    if (!auth.ok) return auth.failure;

    try {
      const result = await listCorrectionDocumentsForReceipt({
        orgId: auth.auth.orgId,
        receiptId: params.receiptId,
        requestingDeviceId: auth.auth.deviceId,
        limit: query.limit,
        offset: query.offset,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, ...result.page };
    } catch (err: unknown) {
      request.log.error({ err }, "GET /pos/receipts/:receiptId/corrections failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.get("/pos/corrections/:eventId", async (request, reply) => {
    const query = (request.query || {}) as DeviceBody;
    const params = request.params as { eventId: string };
    const auth = await requirePosDeviceFromRequest(request, reply, true);
    if (!auth.ok) return auth.failure;

    try {
      const result = await getCorrectionDocumentByEventId({
        orgId: auth.auth.orgId,
        eventId: params.eventId,
        requestingDeviceId: auth.auth.deviceId,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, document: result.document };
    } catch (err: unknown) {
      request.log.error({ err }, "GET /pos/corrections/:eventId failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.get("/pos/receipts/:receiptId/refundable", async (request, reply) => {
    const query = (request.query || {}) as DeviceBody;
    const params = request.params as { receiptId: string };
    const auth = await requirePosDeviceFromRequest(request, reply);
    if (!auth.ok) return auth.failure;

    try {
      const result = await getPosRefundable({
        orgId: auth.auth.orgId,
        deviceId: auth.auth.deviceId,
        receiptId: params.receiptId,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, refundable: result.data };
    } catch (err: unknown) {
      request.log.error({ err }, "GET /pos/receipts/:receiptId/refundable failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });

  app.post("/pos/receipts/:receiptId/refunds", async (request, reply) => {
    const body = (request.body || {}) as DeviceBody & {
      idempotencyKey?: unknown;
      reasonCode?: unknown;
      reasonText?: unknown;
      refundPaymentMethod?: unknown;
      lines?: unknown;
      employeePin?: unknown;
    };
    const params = request.params as { receiptId: string };
    const auth = await requirePosDevice(body, reply);
    if (!auth.ok) return auth.failure;

    // FINANCIAL.GATES.1 — CLOUD_POS_REFUND_READY is server-authoritative per
    // organization (default disabled). A replay of a refund this organization
    // already recorded (same idempotency key) still returns its stored result.
    const refundGate = await loadOrgFinancialGates(auth.auth.orgId);
    if (
      !refundGate.cloudPosRefundReady &&
      !(await refundEventAlreadyRecorded(auth.auth.orgId, String(body.idempotencyKey ?? "").trim()))
    ) {
      reply.code(403);
      return {
        ok: false,
        code: "refund_gate_disabled",
        error: "refund_gate_disabled",
        message: "Completed-sale refunds are not enabled for this organization.",
      };
    }

    // EMP.1e — the refund is performed by a verified employee of this device.
    const session = await authorizeEmployeeSession(
      {
        bearerToken: extractEmployeeSessionToken(request.headers),
        deviceOrgId: auth.auth.orgId,
        deviceId: auth.auth.deviceId,
        requestId: request.id, // AUDIT.LOGIN.1
      },
      employeeAuthDeps,
    );
    if (!session.ok) {
      reply.code(session.statusCode);
      return { ok: false, code: session.code, error: session.code, message: session.message };
    }
    const permissions = session.context.permissions;
    if (!permissions.includes("refunds.partial") && !permissions.includes("refunds.full")) {
      reply.code(403);
      return {
        ok: false,
        code: "PERMISSION_DENIED",
        error: "PERMISSION_DENIED",
        message: "This employee may not perform refunds.",
      };
    }

    // FIX.03A QA-064 — no portal owner credentials: the signed-in employee
    // confirms this one refund with their own PIN (same throttling/lockout as
    // the PIN sign-in). Nothing is issued or stored; the PIN is never logged.
    const pinConfirmed = await confirmEmployeePin(
      {
        orgId: auth.auth.orgId,
        deviceId: auth.auth.deviceId,
        employeeId: session.context.employeeId,
        pin: body.employeePin,
      },
      { findCredential: pinConfirmDeps.findCredential, rateLimit: pinConfirmDeps.rateLimit },
    );
    if (!pinConfirmed.ok) {
      reply.code(pinConfirmed.statusCode);
      if (pinConfirmed.retryAfterMs) {
        reply.header("Retry-After", String(Math.ceil(pinConfirmed.retryAfterMs / 1000)));
      }
      return {
        ok: false,
        code: pinConfirmed.code,
        error: pinConfirmed.code,
        message: pinConfirmed.message,
      };
    }

    try {
      const result = await executePosLineRefund({
        orgId: auth.auth.orgId,
        deviceId: auth.auth.deviceId,
        receiptId: params.receiptId,
        idempotencyKey: String(body.idempotencyKey || ""),
        reasonCode: String(body.reasonCode || ""),
        reasonText: typeof body.reasonText === "string" ? body.reasonText : null,
        refundPaymentMethod: String(body.refundPaymentMethod || ""),
        lines: Array.isArray(body.lines) ? body.lines : [],
        employee: {
          employeeId: session.context.employeeId,
          displayName: session.context.displayName,
          permissions,
        },
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, refund: result.data, replayed: Boolean(result.replayed) };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /pos/receipts/:receiptId/refunds failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });
}
