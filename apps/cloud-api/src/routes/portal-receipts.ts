import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  getCorrectionDocumentByEventId,
  listCorrectionDocumentsForReceipt,
} from "../lib/correctionReceiptDocumentService.js";
import {
  fetchPortalReceiptDetail,
  fetchPortalReceiptsPage,
} from "../lib/portalReceiptsPage.js";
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

export async function registerPortalReceiptsRoutes(app: FastifyInstance) {
  /**
   * GET /portal/receipts
   * Receipt list with period, payment, status, search, and sort filters.
   */
  app.get("/portal/receipts", async (request, reply) => {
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
      paymentMethod?: string;
      status?: string;
      search?: string;
      sort?: string;
      limit?: string;
      offset?: string;
      page?: string;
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
      return await fetchPortalReceiptsPage({
        orgId: payload.orgId,
        customerId: payload.customerId,
        period: window,
        paymentMethod: query.paymentMethod,
        status: query.status,
        search: query.search,
        sort: query.sort,
        limit: query.limit,
        offset: query.offset,
        page: query.page,
      });
    } catch (err: unknown) {
      request.log.error(
        { err, customerId: payload.customerId },
        "GET /portal/receipts failed",
      );
      reply.code(500);
      return {
        ok: false,
        error: "Failed to load receipts",
        message: err instanceof Error ? err.message : "Internal server error",
      };
    }
  });

  /**
   * GET /portal/receipts/:receiptId/corrections
   * Confirmed correction-document summaries for one original receipt.
   */
  app.get("/portal/receipts/:receiptId/corrections", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { message: "Invalid or missing portal token" };
    }

    const { receiptId } = request.params as { receiptId: string };
    const query = request.query as { limit?: unknown; offset?: unknown };

    try {
      const result = await listCorrectionDocumentsForReceipt({
        orgId: payload.orgId,
        receiptId,
        customerId: payload.customerId,
        limit: query.limit,
        offset: query.offset,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, ...result.page };
    } catch (err: unknown) {
      request.log.error(
        { err, customerId: payload.customerId, receiptId },
        "GET /portal/receipts/:receiptId/corrections failed",
      );
      reply.code(500);
      return {
        ok: false,
        error: "Failed to load correction documents",
        message: err instanceof Error ? err.message : "Internal server error",
      };
    }
  });

  /**
   * GET /portal/receipts/:receiptId/corrections/:eventId
   * One complete correction document, verified against the original receipt.
   */
  app.get(
    "/portal/receipts/:receiptId/corrections/:eventId",
    async (request, reply) => {
      let payload: PortalJwtPayload;
      try {
        payload = getPortalAuth(request);
      } catch {
        reply.code(401);
        return { message: "Invalid or missing portal token" };
      }

      const { receiptId, eventId } = request.params as {
        receiptId: string;
        eventId: string;
      };

      try {
        const result = await getCorrectionDocumentByEventId({
          orgId: payload.orgId,
          eventId,
          originalReceiptId: receiptId,
          customerId: payload.customerId,
        });
        if (!result.ok) {
          reply.code(result.statusCode);
          return { ok: false, code: result.code, message: result.message };
        }
        return { ok: true, document: result.document };
      } catch (err: unknown) {
        request.log.error(
          { err, customerId: payload.customerId, receiptId, eventId },
          "GET /portal/receipts/:receiptId/corrections/:eventId failed",
        );
        reply.code(500);
        return {
          ok: false,
          error: "Failed to load correction document",
          message: err instanceof Error ? err.message : "Internal server error",
        };
      }
    },
  );

  app.get("/portal/receipts/:receiptId", async (request, reply) => {
    let payload: PortalJwtPayload;
    try {
      payload = getPortalAuth(request);
    } catch {
      reply.code(401);
      return { message: "Invalid or missing portal token" };
    }

    const { receiptId } = request.params as { receiptId: string };

    try {
      const detail = await fetchPortalReceiptDetail(
        payload.orgId,
        payload.customerId,
        receiptId,
      );

      if (!detail) {
        reply.code(404);
        return { message: "Receipt not found" };
      }

      return detail;
    } catch (err: unknown) {
      request.log.error(
        { err, customerId: payload.customerId, receiptId },
        "GET /portal/receipts/:receiptId failed",
      );
      reply.code(500);
      return {
        ok: false,
        error: "Failed to load receipt detail",
        message: err instanceof Error ? err.message : "Internal server error",
      };
    }
  });
}
