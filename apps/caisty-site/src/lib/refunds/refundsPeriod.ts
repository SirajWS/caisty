import {
  DEFAULT_APPLIED_REPORTS_PERIOD,
  mapReportsPeriodToApi,
  type AppliedReportsPeriod,
} from "../reports/reportsPeriod";

export const DEFAULT_APPLIED_REFUNDS_PERIOD: AppliedReportsPeriod =
  DEFAULT_APPLIED_REPORTS_PERIOD;

export function mapRefundsPeriodToApi(applied: AppliedReportsPeriod): {
  period: string;
  from?: string;
  to?: string;
} {
  return mapReportsPeriodToApi(applied);
}
