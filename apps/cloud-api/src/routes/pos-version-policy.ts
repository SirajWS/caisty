/**
 * TAX.1 R2 — minimum supported POS version, per-organization opt-in.
 *
 *   GET /admin/orgs/:orgId/pos-version-policy  platform superadmin; global minimum,
 *                                              organization setting + audit trail
 *   PUT /admin/orgs/:orgId/pos-version-policy  platform superadmin;
 *                                              { expectedRevision, minVersionEnforced, reason }
 *
 * The global minimum is deployment configuration (CAISTY_POS_MIN_SUPPORTED_VERSION),
 * never changed through the API. Enforcement itself: GET /pos/financial-gates.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { assertPlatformSuperadmin } from "../lib/platformAdminAuth.js";
import {
  currentGlobalMinimumPosVersion,
  listOrgPosVersionPolicyEvents,
  loadOrgPosVersionPolicy,
  saveOrgPosVersionPolicy,
} from "../lib/posVersionPolicy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerPosVersionPolicyRoutes(app: FastifyInstance) {
  app.get("/admin/orgs/:orgId/pos-version-policy", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    if (!UUID.test(orgId)) {
      reply.code(400);
      return { ok: false, code: "invalid_org_id" };
    }
    const [policy, events] = await Promise.all([
      loadOrgPosVersionPolicy(orgId),
      listOrgPosVersionPolicyEvents(orgId).catch(() => []),
    ]);
    const globalMinimum = currentGlobalMinimumPosVersion();
    reply.header("Cache-Control", "no-store");
    return {
      ok: true,
      globalMinimumVersion: globalMinimum,
      effective: Boolean(globalMinimum) && policy.minVersionEnforced,
      policy,
      events,
    };
  });

  app.put("/admin/orgs/:orgId/pos-version-policy", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    const adminUserId = (request as FastifyRequest & { user?: { adminUserId?: string } }).user?.adminUserId ?? "";
    const body = (request.body || {}) as Record<string, unknown>;
    const result = await saveOrgPosVersionPolicy({
      orgId,
      adminUserId,
      expectedRevision: body.expectedRevision,
      minVersionEnforced: body.minVersionEnforced,
      reason: body.reason,
    });
    if (result.ok) {
      request.log.info(
        { orgId, adminUserId, revision: result.policy.revision, minVersionEnforced: result.policy.minVersionEnforced },
        "TAX.1 R2 organization minimum POS version setting changed",
      );
      return { ok: true, policy: result.policy, globalMinimumVersion: currentGlobalMinimumPosVersion() };
    }
    const status =
      result.code === "invalid_request" ? 400
        : result.code === "org_not_found" ? 404
          : result.code === "revision_conflict" ? 409
            : 503;
    reply.code(status);
    return result;
  });
}
