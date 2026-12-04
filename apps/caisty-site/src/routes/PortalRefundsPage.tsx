import React from "react";
import { Undo2, RefreshCw } from "lucide-react";
import { usePortalOutlet } from "./PortalLayout";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { portalLocaleTag } from "../lib/portalLocale";
import { usePortalRefundsData } from "../lib/refunds/usePortalRefundsData";
import { deriveRefundsState } from "../lib/refunds/deriveRefundsState";
import { fetchAllPortalRefundsForExport } from "../lib/refunds/fetchAllPortalRefundsForExport";
import { mapRefundsPeriodToApi } from "../lib/refunds/refundsPeriod";
import {
  appliedPeriodLabel,
  applyCustomDraft,
  customPickerDraft,
  type ReportsPresetId,
} from "../lib/reports/reportsPeriod";
import { PortalPagination } from "../components/portal/PortalPagination";
import { PortalExportPdfButton } from "../components/portal/PortalExportPdfButton";
import { OrdersErrorState } from "../components/orders/OrdersErrorState";
import { buildDocumentMeta, resolveDocumentIdentity } from "../lib/documents/documentMeta";
import { refundActorLabel } from "../lib/refunds/refundActorLabel";
import {
  portalPageShell,
  portalPageSubtitle,
  portalPageTitle,
  portalSecondaryCta,
} from "../lib/portalUi";

const PortalRefundsPage: React.FC = () => {
  const { customer } = usePortalOutlet();
  const { theme } = useTheme();
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  const r = t.refunds;
  const isLight = theme === "light";
  const locale = portalLocaleTag(language);
  const data = usePortalRefundsData(customer);
  const view = React.useMemo(
    () => deriveRefundsState({ data, t, locale }),
    [data, t, locale],
  );

  const [exporting, setExporting] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [draftFrom, setDraftFrom] = React.useState("");
  const [draftTo, setDraftTo] = React.useState("");
  const [draftError, setDraftError] = React.useState<string | null>(null);
  const periodLabel = appliedPeriodLabel(data.applied, t.reports, locale);

  const presets: ReportsPresetId[] = [
    "today",
    "yesterday",
    "7d",
    "30d",
    "week",
    "month",
  ];

  const buildExportPage = React.useCallback(async () => {
    const apiPeriod = mapRefundsPeriodToApi(data.query.period);
    return fetchAllPortalRefundsForExport({
      ...apiPeriod,
      search: data.query.search.trim() || undefined,
      eventType:
        data.query.eventType === "all" ? undefined : data.query.eventType,
      refundType:
        data.query.refundType === "all" ? undefined : data.query.refundType,
      paymentMethod:
        data.query.paymentMethod === "all"
          ? undefined
          : data.query.paymentMethod,
      originDeviceId: data.query.originDeviceId || undefined,
    });
  }, [data.query]);

  const handleExportPdf = React.useCallback(async () => {
    if (data.loading || data.error) return;
    setExporting(true);
    try {
      const identity = await resolveDocumentIdentity(customer);
      const page = await buildExportPage();
      const { exportRefundsPdf, buildRefundsDocumentLabels } = await import(
        "../lib/documents/refundsDocument"
      );
      const labels = buildRefundsDocumentLabels(t);
      exportRefundsPdf({
        meta: {
          ...buildDocumentMeta({
            identity,
            period: { label: periodLabel },
            generatedAt: new Date(),
            timezone: page.timezone,
            currency: page.summary.currency,
            locale,
          }),
          periodFrom: page.from || undefined,
          periodTo: page.to || undefined,
          reportingSource: labels.brandCloud,
          reportingScope: t.pdfDocuments.scopeOrganization,
        },
        labels,
        page,
      });
    } catch {
      // keep UI quiet; user can retry
    } finally {
      setExporting(false);
    }
  }, [buildExportPage, customer, data.error, data.loading, locale, periodLabel, t]);

  const handleExportCsv = React.useCallback(async () => {
    if (data.loading || data.error) return;
    setExporting(true);
    try {
      const identity = await resolveDocumentIdentity(customer);
      const page = await buildExportPage();
      const { exportRefundsCsv } = await import("../lib/documents/refundsCsv");
      exportRefundsCsv({
        meta: {
          ...buildDocumentMeta({
            identity,
            period: { label: periodLabel },
            generatedAt: new Date(),
            timezone: page.timezone,
            currency: page.summary.currency,
            locale,
          }),
          periodFrom: page.from || undefined,
          periodTo: page.to || undefined,
          reportingSource: t.pdfDocuments.brandCloud,
          reportingScope: t.pdfDocuments.scopeOrganization,
        },
        page,
      });
    } catch {
      // keep UI quiet
    } finally {
      setExporting(false);
    }
  }, [buildExportPage, customer, data.error, data.loading, locale, periodLabel, t]);

  const btn = portalSecondaryCta(isLight);

  return (
    <div className={`${portalPageShell()} dashboard-home`}>
      <header className="portal-page-header">
        <div className="portal-page-header-copy">
          <h1 className={portalPageTitle(isLight)}>
            <Undo2 className="inline-block me-2 align-[-0.15em]" size={22} />
            {r.title}
          </h1>
          <p className={portalPageSubtitle(isLight)}>{r.subtitle}</p>
          <p className="text-xs opacity-70 mt-1">
            {r.timezoneLabel}: {view.timezone} · {r.readOnlyNotice}
          </p>
        </div>
        <div className="portal-page-header-actions flex flex-wrap gap-2">
          <button
            type="button"
            className={btn}
            disabled={data.loading || exporting}
            onClick={() => data.reload()}
          >
            <RefreshCw className="w-4 h-4 inline me-1" />
            {r.refresh}
          </button>
          <PortalExportPdfButton
            isLight={isLight}
            loading={exporting}
            disabled={data.loading || data.error || exporting}
            onClick={() => void handleExportPdf()}
            label={r.exportPdf}
            loadingLabel={t.pdfDocuments.exporting}
          />
          <button
            type="button"
            className={btn}
            disabled={data.loading || data.error || exporting}
            onClick={() => void handleExportCsv()}
          >
            {r.exportCsv}
          </button>
        </div>
      </header>

      <div className="mb-4 flex flex-wrap gap-2">
        {(
          [
            ["all", r.tabAll],
            ["refund", r.tabRefunds],
            ["unpaid_cancellation", r.tabUnpaid],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`${btn} ${data.query.eventType === id ? "ring-2 ring-orange-400" : ""}`}
            onClick={() =>
              data.setQuery((q) => ({ ...q, eventType: id, page: 1 }))
            }
          >
            {label}
          </button>
        ))}
      </div>

      <section className="mb-4 flex flex-wrap gap-2 items-end">
        <label className="text-sm">
          <span className="block mb-1 opacity-70">{r.filterPeriod}</span>
          <select
            className="portal-input"
            value={
              data.query.period.period === "custom"
                ? "custom"
                : data.query.period.period
            }
            onChange={(e) => {
              const value = e.target.value;
              if (value === "custom") {
                const draft = customPickerDraft(data.query.period);
                setDraftFrom(draft.from);
                setDraftTo(draft.to);
                setPickerOpen(true);
                return;
              }
              data.setQuery((q) => ({
                ...q,
                period: { period: value as ReportsPresetId },
                page: 1,
              }));
            }}
          >
            {presets.map((id) => (
              <option key={id} value={id}>
                {appliedPeriodLabel({ period: id }, t.reports, locale)}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </label>
        <label className="text-sm grow min-w-[12rem]">
          <span className="block mb-1 opacity-70">{t.receipts.filterSearch}</span>
          <input
            className="portal-input w-full"
            value={data.query.search}
            onChange={(e) =>
              data.setQuery((q) => ({ ...q, search: e.target.value, page: 1 }))
            }
            placeholder={r.searchPlaceholder}
          />
        </label>
        <label className="text-sm">
          <span className="block mb-1 opacity-70">{r.filterRefundType}</span>
          <select
            className="portal-input"
            value={data.query.refundType}
            onChange={(e) =>
              data.setQuery((q) => ({
                ...q,
                refundType: e.target.value as typeof q.refundType,
                page: 1,
              }))
            }
          >
            <option value="all">{r.filterAllTypes}</option>
            <option value="partial">{r.filterPartial}</option>
            <option value="full">{r.filterFull}</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="block mb-1 opacity-70">{r.filterPayment}</span>
          <select
            className="portal-input"
            value={data.query.paymentMethod}
            onChange={(e) =>
              data.setQuery((q) => ({
                ...q,
                paymentMethod: e.target.value as typeof q.paymentMethod,
                page: 1,
              }))
            }
          >
            <option value="all">{r.filterAllPayments}</option>
            <option value="cash">{t.receipts.paymentCash}</option>
            <option value="card">{t.receipts.paymentCard}</option>
            <option value="voucher">{t.receipts.paymentVoucher}</option>
            <option value="other">{t.receipts.paymentOther}</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="block mb-1 opacity-70">{r.filterDevice}</span>
          <select
            className="portal-input"
            value={data.query.originDeviceId}
            onChange={(e) =>
              data.setQuery((q) => ({
                ...q,
                originDeviceId: e.target.value,
                page: 1,
              }))
            }
          >
            <option value="">{r.filterAllDevices}</option>
            {view.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      {pickerOpen ? (
        <div className="mb-4 flex flex-wrap gap-2 items-end">
          <label className="text-sm">
            From
            <input
              type="date"
              className="portal-input block"
              value={draftFrom}
              onChange={(e) => setDraftFrom(e.target.value)}
            />
          </label>
          <label className="text-sm">
            To
            <input
              type="date"
              className="portal-input block"
              value={draftTo}
              onChange={(e) => setDraftTo(e.target.value)}
            />
          </label>
          <button
            type="button"
            className={btn}
            onClick={() => {
              const result = applyCustomDraft(draftFrom, draftTo, t.reports);
              if (!result.ok) {
                setDraftError(result.error);
                return;
              }
              setDraftError(null);
              setPickerOpen(false);
              data.setQuery((q) => ({
                ...q,
                period: result.applied,
                page: 1,
              }));
            }}
          >
            Apply
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => {
              setPickerOpen(false);
              setDraftError(null);
            }}
          >
            Cancel
          </button>
          {draftError ? (
            <span className="text-sm text-red-500">{draftError}</span>
          ) : null}
        </div>
      ) : null}

      {data.loading && !data.page ? (
        <p className="opacity-70">{t.layout.loading}</p>
      ) : null}

      {!data.loading && data.error ? (
        <OrdersErrorState
          isLight={isLight}
          headline={r.errorHeadline}
          description={r.errorDescription}
          retryLabel={r.errorRetry}
          onRetry={() => data.reload()}
        />
      ) : null}

      {!data.error && data.page ? (
        <>
          <section className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {view.summaryCards.map((card) => (
              <div
                key={card.id}
                className="rounded-xl border border-black/10 dark:border-white/10 p-3"
              >
                <div className="text-xs opacity-70">{card.label}</div>
                <div className="text-lg font-semibold mt-1">{card.value}</div>
                {card.hint ? (
                  <div className="text-[11px] opacity-60 mt-1">{card.hint}</div>
                ) : null}
              </div>
            ))}
          </section>

          <section className="mb-4">
            <h2 className="text-sm font-semibold mb-2">{r.paymentAllocationTitle}</h2>
            <div className="flex flex-wrap gap-3 text-sm">
              {view.paymentRows.map((row) => (
                <span key={row.id}>
                  {row.label}: <strong>{row.value}</strong>
                </span>
              ))}
            </div>
            <p className="text-xs opacity-60 mt-2">{r.unpaidNote}</p>
          </section>

          {!view.hasEvents ? (
            <div className="rounded-xl border border-dashed border-black/15 dark:border-white/15 p-8 text-center">
              <h2 className="font-semibold">{r.emptyHeadline}</h2>
              <p className="opacity-70 mt-2">{r.emptyDescription}</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
              <table className="min-w-full text-sm">
                <thead className="bg-black/5 dark:bg-white/5 text-start">
                  <tr>
                    <th className="p-2 text-start">{r.colWhen}</th>
                    <th className="p-2 text-start">{r.colType}</th>
                    <th className="p-2 text-start">{r.colReceipt}</th>
                    <th className="p-2 text-start">{r.colCorrection}</th>
                    <th className="p-2 text-start">{r.colReason}</th>
                    <th className="p-2 text-end">{r.colRefunded}</th>
                    <th className="p-2 text-end">{r.colEstimated}</th>
                    <th className="p-2 text-start">{r.colOriginDevice}</th>
                    <th className="p-2 text-start">{r.colActor}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((row) => (
                    <tr
                      key={row.id}
                      className="border-t border-black/5 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      onClick={() => data.selectEvent(row.id)}
                    >
                      <td className="p-2 whitespace-nowrap">{row.whenLabel}</td>
                      <td className="p-2">{row.typeLabel}</td>
                      <td className="p-2 font-mono text-xs">{row.receiptLabel}</td>
                      <td className="p-2 font-mono text-xs">{row.correctionLabel}</td>
                      <td className="p-2">{row.reasonLabel}</td>
                      <td className="p-2 text-end">{row.refundedLabel}</td>
                      <td className="p-2 text-end">{row.estimatedLabel}</td>
                      <td className="p-2">{row.originDeviceLabel}</td>
                      <td className="p-2">{row.actorLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.page.pagination.totalPages > 1 ? (
            <div className="mt-4">
              <PortalPagination
                pagination={data.page.pagination}
                onPageChange={(page) => data.setPage(page)}
                labels={{
                  previous: t.receipts.paginationPrevious,
                  next: t.receipts.paginationNext,
                  pageOf: t.receipts.paginationPageOf,
                  showing: t.receipts.paginationShowing,
                }}
              />
            </div>
          ) : null}
        </>
      ) : null}

      {data.selectedEvent ? (
        <div
          className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => data.selectEvent(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-neutral-900 p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-semibold text-lg mb-2">{r.detailTitle}</h2>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="opacity-70">{r.colType}</dt>
              <dd>{view.rows.find((x) => x.id === data.selectedEvent?.eventId)?.typeLabel}</dd>
              <dt className="opacity-70">{r.colWhen}</dt>
              <dd>{data.selectedEvent.occurredAt}</dd>
              <dt className="opacity-70">{r.colReceipt}</dt>
              <dd className="font-mono text-xs">
                {data.selectedEvent.receiptNumber ||
                  data.selectedEvent.localOrderId ||
                  r.dash}
              </dd>
              <dt className="opacity-70">{r.colCorrection}</dt>
              <dd className="font-mono text-xs">
                {data.selectedEvent.correctionDisplayReference || r.na}
              </dd>
              <dt className="opacity-70">{r.colReason}</dt>
              <dd>{data.selectedEvent.reason || r.dash}</dd>
              <dt className="opacity-70">{r.colActor}</dt>
              <dd title={data.selectedEvent.actor || undefined}>
                {refundActorLabel(data.selectedEvent, r.ownerAuthorization) || r.dash}
              </dd>
              <dt className="opacity-70">{r.colOriginDevice}</dt>
              <dd>{data.selectedEvent.originDeviceName || r.dash}</dd>
              <dt className="opacity-70">{r.colExecDevice}</dt>
              <dd>{data.selectedEvent.executionDeviceName || r.dash}</dd>
            </dl>
            <p className="text-xs opacity-60 mt-3">{r.readOnlyNotice}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {data.selectedEvent.receiptId ? (
                <a
                  className={btn}
                  href={`/portal/receipts`}
                  onClick={() => data.selectEvent(null)}
                >
                  {r.viewReceipt}
                </a>
              ) : null}
              <button
                type="button"
                className={btn}
                onClick={() => data.selectEvent(null)}
              >
                {r.closeDetail}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default PortalRefundsPage;
