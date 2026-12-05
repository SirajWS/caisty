import type { FastifyInstance } from "fastify";

import { getPosCatalogForOrg } from "../lib/catalogProductService.js";
import {
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";

type PosCatalogQuery = {
  deviceId?: string;
  licenseKey?: string;
  orgId?: string;
};

/**
 * GET /pos/catalog — read-only organization catalog for authenticated POS devices.
 * Organization is taken only from device auth context. Query orgId is ignored.
 */
export async function registerPosCatalogRoutes(app: FastifyInstance) {
  app.get<{ Querystring: PosCatalogQuery }>(
    "/pos/catalog",
    async (request, reply) => {
      // OPS.LOG.1: headers first; legacy query credentials still accepted.
      const auth = await authenticatePosDeviceRequest(request);
      if (!auth.ok) {
        reply.code(auth.statusCode);
        return formatPosDeviceAuthFailure(auth);
      }

      try {
        const catalog = await getPosCatalogForOrg(
          auth.context.orgId,
          auth.context.deviceId,
        );
        if (!catalog.ok) {
          if (catalog.code === "business_currency_invalid") {
            reply.code(404);
            return {
              ok: false,
              error: "business_profile_missing",
              message: "Complete business setup in the customer portal first.",
            };
          }
          reply.code(500);
          return { ok: false, error: "server_error" };
        }

        return {
          ok: true,
          complete: true as const,
          orgId: auth.context.orgId,
          currency: catalog.data.currency,
          currencyPrecision: catalog.data.currencyPrecision,
          products: catalog.data.products,
        };
      } catch (err: unknown) {
        request.log.error({ err }, "GET /pos/catalog failed");
        reply.code(500);
        return { ok: false, error: "server_error" };
      }
    },
  );
}
