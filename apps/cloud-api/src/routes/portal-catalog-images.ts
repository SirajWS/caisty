import type { FastifyInstance } from "fastify";

import { storePosCatalogImage } from "../lib/catalogImageService.js";
import { rejectBodyOrgId } from "../lib/catalogProductValidation.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import { assertActivePortalCatalogAccount } from "../lib/posCatalogGrantService.js";

export async function registerPortalCatalogImageRoutes(app: FastifyInstance) {
  app.post("/portal/catalog/images", async (request, reply) => {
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

    const body = (request.body || {}) as Record<string, unknown>;
    const orgOverride = rejectBodyOrgId(body);
    if (orgOverride) {
      reply.code(403);
      return {
        ok: false,
        code: "forbidden_field",
        message: "orgId cannot be supplied by the client.",
        field: orgOverride,
      };
    }

    const account = await assertActivePortalCatalogAccount(portal);
    if (!account.ok) {
      reply.code(account.statusCode);
      return { ok: false, code: account.code, message: account.message };
    }

    try {
      const stored = await storePosCatalogImage({
        orgId: account.orgId,
        dataUrl: body.dataUrl,
        bytesBase64: body.bytesBase64,
      });
      if (!stored.ok) {
        reply.code(422);
        return { ok: false, code: stored.code, message: stored.message };
      }
      reply.code(201);
      return { ok: true, image: stored.data };
    } catch (err: unknown) {
      request.log.error({ err }, "POST /portal/catalog/images failed");
      reply.code(500);
      return { ok: false, error: "server_error" };
    }
  });
}
