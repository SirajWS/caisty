/**
 * FINANCIAL.GATES.1 — organization financial readiness gates.
 *
 *   GET /pos/financial-gates               device credentials; own organization only
 *   GET /admin/orgs/:orgId/financial-gates platform superadmin; current + audit trail
 *   PUT /admin/orgs/:orgId/financial-gates platform superadmin; reason + expectedRevision
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  listOrgFinancialGateEvents,
  loadOrgFinancialGates,
  posFinancialGatesPayload,
  saveOrgFinancialGates,
} from "../lib/financialGates.js";
import { assertPlatformSuperadmin } from "../lib/platformAdminAuth.js";
import { formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerFinancialGatesRoutes(app: FastifyInstance) {
  app.get("/pos/financial-gates", async (request, reply) => {
    const auth = await authenticatePosDeviceRequest(
      request as Parameters<typeof authenticatePosDeviceRequest>[0],
    );
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }
    const gates = await loadOrgFinancialGates(auth.context.orgId);
    reply.header("Cache-Control", "no-store");
    // Unreadable configuration is NOT "disabled": answering false would make an
    // enabled register fall back to the version 1 calculation. Devices keep
    // their last configuration (which ages out into a blocked state) instead.
    if (gates.source === "unavailable") {
      reply.code(503);
      return {
        ok: false,
        code: "financial_gates_unavailable",
        message: "Financial gate configuration is temporarily unavailable.",
      };
    }
    return posFinancialGatesPayload(gates, {
      orgId: auth.context.orgId,
      deviceId: auth.context.deviceId,
    });
  });

  app.get("/admin/orgs/:orgId/financial-gates", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    if (!UUID.test(orgId)) {
      reply.code(400);
      return { ok: false, code: "invalid_org_id" };
    }
    const [gates, events] = await Promise.all([
      loadOrgFinancialGates(orgId),
      listOrgFinancialGateEvents(orgId),
    ]);
    reply.header("Cache-Control", "no-store");
    return { ok: true, gates, events };
  });

  app.put("/admin/orgs/:orgId/financial-gates", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    const adminUserId = (request as FastifyRequest & { user?: { adminUserId?: string } }).user?.adminUserId ?? "";
    const body = (request.body || {}) as Record<string, unknown>;
    const result = await saveOrgFinancialGates({
      orgId,
      adminUserId,
      expectedRevision: body.expectedRevision,
      checkoutInclusiveVatReady: body.checkoutInclusiveVatReady,
      cloudPosRefundReady: body.cloudPosRefundReady,
      legacyCheckoutBlocked: body.legacyCheckoutBlocked,
      reason: body.reason,
    });
    if (result.ok) {
      request.log.info(
        {
          orgId,
          adminUserId,
          revision: result.gates.revision,
          checkoutInclusiveVatReady: result.gates.checkoutInclusiveVatReady,
          cloudPosRefundReady: result.gates.cloudPosRefundReady,
          legacyCheckoutBlocked: result.gates.legacyCheckoutBlocked,
        },
        "FINANCIAL.GATES.1 organization financial gates changed",
      );
      return { ok: true, gates: result.gates };
    }
    const status =
      result.code === "invalid_request" ? 400
        : result.code === "org_not_found" ? 404
          : result.code === "revision_conflict" || result.code === "version1_restore_refused" ? 409
            : 503;
    reply.code(status);
    return result;
  });
}
