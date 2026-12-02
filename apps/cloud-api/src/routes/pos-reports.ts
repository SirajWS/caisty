import type { FastifyInstance, FastifyRequest } from "fastify";

import { FINANCIAL_REPORTING_TIMEZONE } from "../lib/financialReporting.js";
import {
  loadPosFinancialReportingBundle,
  reportingCalendarBounds,
  serializeProductReporting,
} from "../lib/portalFinancialReportingLoad.js";
import {
  buildAdjustedRevenueSeries,
  countOrdersByBerlinDay,
  countOrdersByBerlinHour,
  countOrdersByBerlinMonth,
  fillCustomRevenueSeries,
  fillSalesByHour24,
} from "../lib/portalReports.js";
import {
  parseCustomReportRange,
  parseIsoCalendarDate,
  parsePortalReportsSummaryQuery,
  PortalReportsQueryError,
  revenueSeriesGranularityForWindow,
  type PortalReportsWindow,
} from "../lib/portalReportsPeriod.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";

type PosDeviceReportQuery = {
  date?: string;
  from?: string;
  to?: string;
  period?: string;
  deviceId?: string;
  licenseKey?: string;
};

function resolveDeviceAuthQuery(request: FastifyRequest<{ Querystring: PosDeviceReportQuery }>) {
  const headerDeviceId = request.headers["x-device-id"];
  const headerLicenseKey = request.headers["x-license-key"];
  const deviceId =
    (typeof request.query.deviceId === "string" && request.query.deviceId.trim()) ||
    (typeof headerDeviceId === "string" ? headerDeviceId.trim() : "") ||
    undefined;
  const licenseKey =
    (typeof request.query.licenseKey === "string" && request.query.licenseKey.trim()) ||
    (typeof headerLicenseKey === "string" ? headerLicenseKey.trim() : "") ||
    undefined;
  return { deviceId, licenseKey };
}

function buildPosSalesReportSeries(
  window: PortalReportsWindow,
  aggregation: Awaited<
    ReturnType<typeof loadPosFinancialReportingBundle>
  >["aggregation"],
) {
  const granularity = revenueSeriesGranularityForWindow(window);
  // Original receipt counts by Berlin sale bucket (authoritative for Sales Reports).
  const maps = {
    ordersByHour: countOrdersByBerlinHour(aggregation.originalMovements),
    ordersByDay: countOrdersByBerlinDay(aggregation.originalMovements),
    ordersByMonth: countOrdersByBerlinMonth(aggregation.originalMovements),
  };
  let revenueSeries = buildAdjustedRevenueSeries({
    granularity,
    original: aggregation.originalMovements,
    refunded: aggregation.refundedMovements,
    ...maps,
  });

  if (window.kind === "custom") {
    revenueSeries = fillCustomRevenueSeries(granularity, window, revenueSeries);
  }

  let salesByHour:
    | Array<{
        hour: number;
        revenueMinor: number;
        ordersCount: number;
        originalGrossMinor?: number;
        refundedGrossMinor?: number;
        adjustedGrossMinor?: number;
        originalNetMinor?: number | null;
        refundedNetMinor?: number | null;
        adjustedNetMinor?: number | null;
        originalVatMinor?: number | null;
        refundedVatMinor?: number | null;
        adjustedVatMinor?: number | null;
        incompleteNetVat?: boolean;
      }>
    | undefined;

  if (granularity === "hour") {
    const hourlySeries = buildAdjustedRevenueSeries({
      granularity: "hour",
      original: aggregation.originalMovements,
      refunded: aggregation.refundedMovements,
      ...maps,
    });
    salesByHour = fillSalesByHour24(
      hourlySeries.map((point) => ({
        hour: Number.parseInt(point.label.slice(0, 2), 10),
        revenueMinor: point.adjustedGrossMinor ?? point.revenueMinor,
        ordersCount: point.ordersCount,
        originalGrossMinor: point.originalGrossMinor,
        refundedGrossMinor: point.refundedGrossMinor,
        adjustedGrossMinor: point.adjustedGrossMinor,
        originalNetMinor: point.originalNetMinor,
        refundedNetMinor: point.refundedNetMinor,
        adjustedNetMinor: point.adjustedNetMinor,
        originalVatMinor: point.originalVatMinor,
        refundedVatMinor: point.refundedVatMinor,
        adjustedVatMinor: point.adjustedVatMinor,
        incompleteNetVat: point.incompleteNetVat,
      })),
    );
  }

  return { granularity, revenueSeries, salesByHour };
}

/**
 * Device-auth POS financial reporting routes.
 * GET /pos/reports/daily — single Berlin calendar day
 * GET /pos/reports/summary — period / custom range (same calculator as portal)
 */
export async function registerPosReportsRoutes(app: FastifyInstance) {
  app.get<{ Querystring: PosDeviceReportQuery }>(
    "/pos/reports/daily",
    async (request, reply) => {
      const { deviceId, licenseKey } = resolveDeviceAuthQuery(request);
      const { date: dateRaw } = request.query;

      const auth = await authenticatePosDevice({ deviceId, licenseKey });
      if (!auth.ok) {
        reply.code(auth.statusCode);
        return formatPosDeviceAuthFailure(auth);
      }

      const customerId = String(auth.context.customerId || "").trim();
      if (!customerId) {
        reply.code(400);
        return {
          ok: false,
          error: "customer_context_missing",
          message:
            "This device has no customer context for organization financial reporting.",
        };
      }

      const parsedDate = parseIsoCalendarDate(String(dateRaw || "").trim());
      if (!parsedDate) {
        reply.code(400);
        return {
          ok: false,
          error: "invalid_date",
          message: "Query parameter date must be a valid ISO calendar date (YYYY-MM-DD).",
        };
      }

      try {
        parseCustomReportRange(parsedDate, parsedDate);
      } catch (err) {
        if (err instanceof PortalReportsQueryError) {
          reply.code(err.statusCode);
          return { ok: false, error: err.code, message: err.message };
        }
        throw err;
      }

      try {
        const bundle = await loadPosFinancialReportingBundle({
          orgId: auth.context.orgId,
          customerId,
          period: {
            kind: "custom",
            period: "custom",
            from: parsedDate,
            to: parsedDate,
          },
        });

        return {
          ok: true,
          orgId: auth.context.orgId,
          deviceId: auth.context.deviceId,
          date: parsedDate,
          timezone: FINANCIAL_REPORTING_TIMEZONE,
          scope: "organization" as const,
          period: bundle.finance.period,
          salePeriodSemantics: bundle.finance.salePeriodSemantics,
          refundPeriodSemantics: bundle.finance.refundPeriodSemantics,
          posFinancial: bundle.finance,
        };
      } catch (err: unknown) {
        request.log.error({ err }, "GET /pos/reports/daily failed");
        reply.code(500);
        return { ok: false, error: "server_error" };
      }
    },
  );

  app.get<{ Querystring: PosDeviceReportQuery }>(
    "/pos/reports/summary",
    async (request, reply) => {
      const { deviceId, licenseKey } = resolveDeviceAuthQuery(request);

      const auth = await authenticatePosDevice({ deviceId, licenseKey });
      if (!auth.ok) {
        reply.code(auth.statusCode);
        return formatPosDeviceAuthFailure(auth);
      }

      const customerId = String(auth.context.customerId || "").trim();
      if (!customerId) {
        reply.code(400);
        return {
          ok: false,
          error: "customer_context_missing",
          message:
            "This device has no customer context for organization financial reporting.",
        };
      }

      let window: PortalReportsWindow;
      try {
        const fromRaw = String(request.query.from || "").trim();
        const toRaw = String(request.query.to || "").trim();
        const periodRaw = String(request.query.period || "").trim();
        // Prefer explicit from/to custom range (Sales Reports date inputs).
        if (fromRaw || toRaw || periodRaw === "custom") {
          const from = parseIsoCalendarDate(fromRaw);
          const to = parseIsoCalendarDate(toRaw || fromRaw);
          if (!from || !to) {
            reply.code(400);
            return {
              ok: false,
              error: "invalid_date",
              message: "Query parameters from/to must be valid ISO calendar dates (YYYY-MM-DD).",
            };
          }
          const range = parseCustomReportRange(from, to);
          window = { kind: "custom", period: "custom", from: range.from, to: range.to };
        } else {
          window = parsePortalReportsSummaryQuery({
            period: periodRaw || "today",
          });
        }
      } catch (err) {
        if (err instanceof PortalReportsQueryError) {
          reply.code(err.statusCode);
          return { ok: false, error: err.code, message: err.message };
        }
        throw err;
      }

      try {
        const bundle = await loadPosFinancialReportingBundle({
          orgId: auth.context.orgId,
          customerId,
          period: window,
        });
        const productReporting = serializeProductReporting(bundle.aggregation);
        const series = buildPosSalesReportSeries(window, bundle.aggregation);
        const bounds = reportingCalendarBounds(window);

        return {
          ok: true,
          orgId: auth.context.orgId,
          deviceId: auth.context.deviceId,
          timezone: FINANCIAL_REPORTING_TIMEZONE,
          scope: "organization" as const,
          period: bundle.finance.period,
          from: bounds.fromInclusive,
          to: bounds.toInclusive,
          salePeriodSemantics: bundle.finance.salePeriodSemantics,
          refundPeriodSemantics: bundle.finance.refundPeriodSemantics,
          granularity: series.granularity,
          posFinancial: bundle.finance,
          productReporting,
          revenueSeries: series.revenueSeries,
          salesByHour: series.salesByHour ?? null,
        };
      } catch (err: unknown) {
        request.log.error({ err }, "GET /pos/reports/summary failed");
        reply.code(500);
        return { ok: false, error: "server_error" };
      }
    },
  );
}
