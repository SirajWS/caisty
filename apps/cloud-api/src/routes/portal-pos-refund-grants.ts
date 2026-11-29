import type { FastifyInstance } from "fastify";

import { issuePosRefundGrant } from "../lib/posRefundGrantService.js";
import { verifyPortalToken } from "../lib/portalJwt.js";

export async function registerPortalPosRefundGrantRoutes(app: FastifyInstance) {
  app.post("/portal/pos-refund-grants", async (request, reply) => {
    const auth = request.headers.authorization;
    if (!auth?.startsWith("Bearer ")) {
      reply.code(401);
      return { ok: false, code: "invalid_token", message: "Portal authorization is required." };
    }
    let portal;
    try {
      portal = verifyPortalToken(auth.slice("Bearer ".length));
    } catch {
      reply.code(401);
      return { ok: false, code: "invalid_token", message: "Invalid or expired portal session." };
    }

    const body = (request.body || {}) as { deviceId?: unknown };
    try {
      const result = await issuePosRefundGrant(portal, body.deviceId);
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, grant: result.data };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /portal/pos-refund-grants failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });
}
