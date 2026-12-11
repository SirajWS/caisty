/**
 * FINANCIAL.GATES.1 — organization financial readiness gates.
 *
 *   GET /pos/financial-gates               device credentials; own organization only;
 *                                          426 pos_version_unsupported below the
 *                                          minimum POS version (TAX.1 R2)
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
import {
  checkPosVersionForOrg,
  posVersionUnsupportedPayload,
  readClientPosVersion,
} from "../lib/posVersionPolicy.js";
import { formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";

import { isSelfServiceLifecycleTrialEnabled, loadOrgEntitlement } from "../lib/orgSubscriptionLifecycle.js";
import { posEntitlementPayload } from "./subscription-lifecycle.js";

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
    reply.header("Cache-Control", "no-store");
    // TAX.1 R2: a register below the minimum POS version (or not reporting one)
    // never receives a checkout configuration once its organization enforces
    // the minimum. Sync, history and recovery routes are not affected.
    const device = { orgId: auth.context.orgId, deviceId: auth.context.deviceId };
    const versionCheck = await checkPosVersionForOrg(
      auth.context.orgId,
      readClientPosVersion(request.headers as Record<string, unknown>),
    );
    if (versionCheck.status === "unavailable") {
      reply.code(503);
      return {
        ok: false,
        code: "pos_version_policy_unavailable",
        message: "Minimum POS version configuration is temporarily unavailable.",
      };
    }
    if (!versionCheck.decision.supported) {
      request.log.info(
        {
          orgId: device.orgId,
          deviceId: device.deviceId,
          reason: versionCheck.decision.code,
          clientVersion: versionCheck.decision.clientVersion,
          minimumVersion: versionCheck.decision.minimumVersion,
        },
        "TAX.1 R2 POS version below minimum: no checkout configuration issued",
      );
      reply.code(426);
      return posVersionUnsupportedPayload(versionCheck.decision, device);
    }
    const gates = await loadOrgFinancialGates(auth.context.orgId);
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
    let subscriptionEntitlement;
    if (isSelfServiceLifecycleTrialEnabled()) {
      const check = await loadOrgEntitlement(device.orgId);
      if (check.status === "unavailable") {
        return reply.code(503).send({ ok: false, code: "entitlement_unavailable" });
      }
      subscriptionEntitlement = posEntitlementPayload(check.entitlement, device);
    }
    return {
      ...(subscriptionEntitlement && { subscriptionEntitlement }),
      ...posFinancialGatesPayload(gates, device),
      posVersionPolicy: {
        enforced: versionCheck.decision.enforced,
        minimumVersion: versionCheck.decision.enforced ? versionCheck.decision.minimumVersion : null,
      },
    };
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
