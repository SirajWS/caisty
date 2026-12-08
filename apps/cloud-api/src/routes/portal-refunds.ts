import type { FastifyInstance, FastifyRequest } from "fastify";

import { fetchPortalRefundsPage } from "../lib/portalRefundsPage.js";
import {
  parsePortalReportsSummaryQuery,
  PortalReportsQueryError,
} from "../lib/portalReportsPeriod.js";
import { verifyPortalToken } from "../lib/portalJwt.js";
import { loadOrgReportingTimeZone } from "../lib/orgTimezone.js";

interface PortalJwtPayload {
  customerId: string;
  orgId: string;
  iat: number;
  exp: number;
}

function getPortalAuth(request: FastifyRequest): PortalJwtPayload {
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    throw new Error("Missing portal token");
  }
  const token = auth.slice("Bearer ".length);
  return verifyPortalToken(token) as PortalJwtPayload;
}

export async function registerPortalRefundsRoutes(app: FastifyInstance) {
  /**
   * GET /portal/refunds
   * Organization-wide cancellations & confirmed refunds overview.
   * Read-only. Event date = refund occurredAt / unpaid cancel soldAt.
   */
  app.get("/portal/refunds", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { message: "Invalid or missing portal token" };
    }

    const query = request.query as {
      period?: string | string[];
      from?: string | string[];
      to?: string | string[];
      search?: string;
      eventType?: string;
      refundType?: string;
      paymentMethod?: string;
      originDeviceId?: string;
      executionDeviceId?: string;
      actorId?: string;
      limit?: string;
      offset?: string;
      page?: string;
      exportAll?: string;
    };

    const timeZone = await loadOrgReportingTimeZone(payload.orgId);
    let window;
    try {
      window = parsePortalReportsSummaryQuery(query, new Date(), timeZone);
    } catch (err: unknown) {
      if (err instanceof PortalReportsQueryError) {
        reply.code(400);
        return {
          ok: false,
          error: err.code,
          message: err.message,
        };
      }
      throw err;
    }

    try {
      return await fetchPortalRefundsPage({
        orgId: payload.orgId,
        customerId: payload.customerId,
        period: window,
        search: query.search,
        eventType: query.eventType,
        refundType: query.refundType,
        paymentMethod: query.paymentMethod,
        originDeviceId: query.originDeviceId,
        executionDeviceId: query.executionDeviceId,
        actorId: query.actorId,
        limit: query.limit,
        offset: query.offset,
        page: query.page,
        exportAll:
          query.exportAll === "1" ||
          query.exportAll === "true" ||
          query.exportAll === "yes",
      });
    } catch (err: unknown) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: string }).code || "")
          : "";
      if (code === "export_too_large") {
        reply.code(400);
        return {
          ok: false,
          error: code,
          message: err instanceof Error ? err.message : "Export too large",
        };
      }
      request.log.error(
        { err, customerId: payload.customerId },
        "GET /portal/refunds failed",
      );
      reply.code(500);
      return {
        ok: false,
        error: "Failed to load cancellations and refunds",
        message: err instanceof Error ? err.message : "Internal server error",
      };
    }
  });
}
