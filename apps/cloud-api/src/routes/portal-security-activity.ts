/**
 * PORTAL.AUDIT.1 — read-only Security Activity API for merchant owners.
 * Owner authorization (EMP.OWNER.1); the organization always comes from the
 * verified owner, never from the request.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  requireMerchantOwner as requireMerchantOwnerDefault,
} from "../lib/employees/merchantOwnerAuth.js";
import {
  dbSecurityActivityStore,
  loadSecurityActivityPage,
  parseSecurityActivityQuery,
  type SecurityActivityStore,
} from "../lib/security/portalSecurityActivity.js";

export type PortalSecurityActivityDeps = {
  store?: SecurityActivityStore;
  requireMerchantOwner?: typeof requireMerchantOwnerDefault;
};

export async function registerPortalSecurityActivityRoutes(
  app: FastifyInstance,
  deps: PortalSecurityActivityDeps = {},
) {
  const store = deps.store ?? dbSecurityActivityStore;
  const requireOwner = deps.requireMerchantOwner ?? requireMerchantOwnerDefault;

  async function owner(request: FastifyRequest) {
    return requireOwner({ authorization: request.headers.authorization });
  }

  app.get("/portal/security-activity", async (request, reply) => {
    const auth = await owner(request);
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return { ok: false, code: auth.code, message: auth.message };
    }
    const parsed = parseSecurityActivityQuery((request.query ?? {}) as Record<string, unknown>);
    if (!parsed.ok) {
      reply.code(400);
      return { ok: false, code: parsed.code, field: parsed.field };
    }
    try {
      const page = await loadSecurityActivityPage(store, auth.actor.orgId, parsed.filters);
      return { ok: true, ...page };
    } catch (err) {
      request.log.error({ errorName: err instanceof Error ? err.name : "Error" }, "Security activity query failed");
      reply.code(503);
      return { ok: false, code: "SERVICE_UNAVAILABLE", message: "Security activity is unavailable." };
    }
  });

  app.get("/portal/security-activity/filters", async (request, reply) => {
    const auth = await owner(request);
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return { ok: false, code: auth.code, message: auth.message };
    }
    try {
      return { ok: true, ...(await store.filterOptions(auth.actor.orgId)) };
    } catch (err) {
      request.log.error({ errorName: err instanceof Error ? err.name : "Error" }, "Security activity filters failed");
      reply.code(503);
      return { ok: false, code: "SERVICE_UNAVAILABLE", message: "Security activity is unavailable." };
    }
  });
}
