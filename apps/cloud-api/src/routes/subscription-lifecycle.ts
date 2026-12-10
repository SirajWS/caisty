/**
 * WAVE2-A — subscription lifecycle and 30-day Free Trial (migration 058).
 *
 *   GET  /pos/entitlement                         device credentials; own organization;
 *                                                 200 decision, 503 when unreadable
 *   GET  /portal/subscription-status              portal JWT; own organization; read-only
 *   GET  /admin/orgs/:orgId/subscription-lifecycle  platform superadmin; row, entitlement, audit
 *   POST /admin/orgs/:orgId/subscription-lifecycle/transitions
 *                                                 platform superadmin;
 *                                                 { action, expectedRevision, reason, ... }
 *
 * The decision only concerns STARTING NEW SALES. Sync of completed sales
 * (POST /pos/sync/batch), pulls, receipts, reports, licence and recovery routes
 * never consult the lifecycle. Payment providers are out of scope: states are
 * changed here by a superadmin (manual transitions) or by the self-service
 * trial start (portal-trial-license.ts).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { assertPlatformSuperadmin } from "../lib/platformAdminAuth.js";
import { formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import {
  applyOrgSubscriptionLifecycleAction,
  listOrgSubscriptionLifecycleEvents,
  loadOrgEntitlement,
  loadOrgSubscriptionLifecycle,
} from "../lib/orgSubscriptionLifecycle.js";
import { evaluateEntitlement, type Entitlement, type LifecycleAction } from "../lib/subscriptionLifecycle.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long a register may rely on an answer before it should ask again (it never unblocks by age). */
export const ENTITLEMENT_MAX_AGE_SECONDS = 6 * 60 * 60;

/** POS payload: decision bound to organization + device. */
export function posEntitlementPayload(
  entitlement: Entitlement,
  device: { orgId: string; deviceId: string },
  now: Date = new Date(),
) {
  return {
    ok: true as const,
    orgId: device.orgId,
    deviceId: device.deviceId,
    managed: entitlement.managed,
    state: entitlement.state,
    plan: entitlement.plan,
    enforced: entitlement.enforced,
    newSalesAllowed: entitlement.newSalesAllowed,
    readAccess: true as const,
    syncCompletedSales: true as const,
    salesAllowedUntil: entitlement.enforced ? entitlement.salesAllowedUntil : null,
    trialEndsAt: entitlement.trialEndsAt,
    currentPeriodEnd: entitlement.currentPeriodEnd,
    graceEndsAt: entitlement.graceEndsAt,
    accessEndsAt: entitlement.accessEndsAt,
    daysRemaining: entitlement.daysRemaining,
    warning: entitlement.warning,
    // Machine code for the POS message; never an auth/licence code.
    lifecycleReason: entitlement.reasonCode,
    seatLimit: entitlement.seatLimit,
    revision: entitlement.revision,
    issuedAt: now.toISOString(),
    maxAgeSeconds: ENTITLEMENT_MAX_AGE_SECONDS,
  };
}

/** Portal view: no admin ids, reasons or audit detail. */
export function portalSubscriptionStatusPayload(entitlement: Entitlement) {
  return {
    ok: true as const,
    managed: entitlement.managed,
    state: entitlement.state,
    plan: entitlement.plan,
    enforced: entitlement.enforced,
    newSalesAllowed: entitlement.newSalesAllowed,
    wouldBlockNewSales: entitlement.wouldBlockNewSales,
    salesAllowedUntil: entitlement.salesAllowedUntil,
    trialStartedAt: entitlement.trialStartedAt,
    trialEndsAt: entitlement.trialEndsAt,
    currentPeriodEnd: entitlement.currentPeriodEnd,
    graceEndsAt: entitlement.graceEndsAt,
    accessEndsAt: entitlement.accessEndsAt,
    daysRemaining: entitlement.daysRemaining,
    warning: entitlement.warning,
    reasonCode: entitlement.reasonCode,
    seatLimit: entitlement.seatLimit,
  };
}

function portalOrgId(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  try {
    const payload = verifyPortalToken(auth.slice("Bearer ".length)) as { orgId?: unknown };
    const orgId = typeof payload?.orgId === "string" ? payload.orgId : "";
    return UUID.test(orgId) ? orgId : null;
  } catch {
    return null;
  }
}

export async function registerSubscriptionLifecycleRoutes(app: FastifyInstance) {
  app.get("/pos/entitlement", async (request, reply) => {
    const auth = await authenticatePosDeviceRequest(
      request as Parameters<typeof authenticatePosDeviceRequest>[0],
    );
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }
    reply.header("Cache-Control", "no-store");
    const now = new Date();
    const check = await loadOrgEntitlement(auth.context.orgId, now);
    if (check.status === "unavailable") {
      // Never "allowed" on an unreadable lifecycle: the register keeps its last answer.
      reply.code(503);
      return {
        ok: false,
        code: "entitlement_unavailable",
        message: "Subscription status is temporarily unavailable.",
      };
    }
    const device = { orgId: auth.context.orgId, deviceId: auth.context.deviceId };
    if (!check.entitlement.newSalesAllowed) {
      request.log.info(
        { orgId: device.orgId, deviceId: device.deviceId, state: check.entitlement.state, revision: check.entitlement.revision },
        "WAVE2-A subscription lifecycle: new sales blocked for this organization (sync unaffected)",
      );
    }
    return posEntitlementPayload(check.entitlement, device, now);
  });

  app.get("/portal/subscription-status", async (request, reply) => {
    const orgId = portalOrgId(request);
    if (!orgId) {
      reply.code(401);
      return { ok: false, reason: "unauthenticated" };
    }
    reply.header("Cache-Control", "no-store");
    const check = await loadOrgEntitlement(orgId);
    if (check.status === "unavailable") {
      reply.code(503);
      return { ok: false, code: "entitlement_unavailable" };
    }
    return portalSubscriptionStatusPayload(check.entitlement);
  });

  app.get("/admin/orgs/:orgId/subscription-lifecycle", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    if (!UUID.test(orgId)) {
      reply.code(400);
      return { ok: false, code: "invalid_org_id" };
    }
    reply.header("Cache-Control", "no-store");
    const [stored, events] = await Promise.all([
      loadOrgSubscriptionLifecycle(orgId),
      listOrgSubscriptionLifecycleEvents(orgId).catch(() => []),
    ]);
    if (stored.source === "unavailable") {
      reply.code(503);
      return { ok: false, code: "unavailable" };
    }
    return {
      ok: true,
      lifecycle: stored,
      entitlement: evaluateEntitlement(stored.record, new Date()),
      events,
    };
  });

  app.post("/admin/orgs/:orgId/subscription-lifecycle/transitions", async (request, reply) => {
    if (!(await assertPlatformSuperadmin(request, reply))) return reply;
    const { orgId } = request.params as { orgId: string };
    const adminUserId = (request as FastifyRequest & { user?: { adminUserId?: string } }).user?.adminUserId ?? "";
    const body = (request.body || {}) as Record<string, unknown>;
    const { expectedRevision, reason, ...rest } = body;
    const result = await applyOrgSubscriptionLifecycleAction({
      orgId,
      adminUserId,
      expectedRevision,
      reason,
      action: rest as unknown as LifecycleAction,
    });
    if (result.ok) {
      request.log.info(
        {
          orgId,
          adminUserId,
          action: rest.action,
          state: result.lifecycle.record?.state,
          enforced: result.lifecycle.record?.enforced,
          revision: result.lifecycle.record?.revision,
        },
        "WAVE2-A subscription lifecycle changed",
      );
      return { ok: true, lifecycle: result.lifecycle, entitlement: result.entitlement };
    }
    const status =
      result.code === "invalid_request" ? 400
        : result.code === "org_not_found" ? 404
          : result.code === "revision_conflict" || result.code === "invalid_transition" ? 409
            : 503;
    reply.code(status);
    return result;
  });
}
