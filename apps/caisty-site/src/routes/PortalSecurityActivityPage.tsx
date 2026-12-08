/**
 * PORTAL.AUDIT.1 — Business Portal Security Activity (read-only).
 *
 * Owner-only view of employee authentication events (AUDIT.LOGIN.1).
 * Authorization and organization isolation are enforced server-side; the page
 * only renders the allowlisted fields the API returns (no PINs, passwords,
 * tokens, session ids or license keys).
 */
import React from "react";
import { RefreshCw } from "lucide-react";

import { PortalPagination } from "../components/portal/PortalPagination";
import { useLanguage } from "../lib/LanguageContext";
import { portalLocaleTag } from "../lib/portalLocale";
import { portalLicenseStatusBadge, portalPageShell, portalPageSubtitle, portalPageTitle } from "../lib/portalUi";
import type { PortalPaginationMeta } from "../lib/portal/portalPagination";
import {
  SECURITY_EVENT_TYPES,
  getSecurityActivity,
  getSecurityActivityFilters,
  type SecurityActivityFilterOptions,
  type SecurityActivityItem,
  type SecurityActivityQuery,
} from "../lib/security/portalSecurityActivityApi";
import {
  EMPTY_SECURITY_QUERY,
  employeeText,
  eventLabel,
  formatSecurityTime,
  isSecurityDateRangeValid,
  resultBadgeStatus,
  resultLabel,
  roleText,
  securityActivityErrorKey,
  stationText,
  type SecurityErrorKey,
} from "../lib/security/securityActivityState";
import { useTheme } from "../lib/theme";
import { getPortalTranslations } from "../lib/translations";

export default function PortalSecurityActivityPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const t = getPortalTranslations(language).securityActivity;
  const localeTag = portalLocaleTag(language);

  const [draft, setDraft] = React.useState<SecurityActivityQuery>(EMPTY_SECURITY_QUERY);
  const [query, setQuery] = React.useState<SecurityActivityQuery>(EMPTY_SECURITY_QUERY);
  const [options, setOptions] = React.useState<SecurityActivityFilterOptions | null>(null);
  const [items, setItems] = React.useState<SecurityActivityItem[]>([]);
  const [pagination, setPagination] = React.useState<PortalPaginationMeta | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<SecurityErrorKey | null>(null);
  const [reloadTick, setReloadTick] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    getSecurityActivityFilters()
      .then((o) => {
        if (!cancelled) setOptions(o);
      })
      .catch(() => {
        if (!cancelled) setOptions({ employees: [], stations: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getSecurityActivity(query)
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setPagination(res.pagination);
      })
      .catch((err) => {
        if (cancelled) return;
        setItems([]);
        setPagination(null);
        setError(securityActivityErrorKey(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, reloadTick]);

  const rangeValid = isSecurityDateRangeValid(draft);
  const blockedAccess = error === "errorOwnerOnly" || error === "errorOwnerUnassigned";

  function apply(e: React.FormEvent) {
    e.preventDefault();
    if (!rangeValid) return;
    setQuery({ ...draft, page: 1 });
  }

  function reset() {
    setDraft(EMPTY_SECURITY_QUERY);
    setQuery(EMPTY_SECURITY_QUERY);
  }

  const set = (k: keyof SecurityActivityQuery) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [k]: e.target.value }));

  return (
    <div className={`${portalPageShell()} portal-security-activity-page`} data-testid="security-activity-page">
      <header className="portal-channels-header">
        <div>
          <h1 className={portalPageTitle(isLight)}>{t.title}</h1>
          <p className={portalPageSubtitle(isLight)}>{t.subtitle}</p>
          <p className="portal-employee-hint">{t.privacyNote}</p>
        </div>
        <div className="portal-channels-actions">
          <button
            type="button"
            className="portal-channel-btn-secondary"
            onClick={() => setReloadTick((n) => n + 1)}
            disabled={loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t.refresh}</span>
          </button>
        </div>
      </header>

      {!blockedAccess ? (
        <form className="flex flex-wrap items-end gap-3 mb-4" onSubmit={apply} data-testid="security-activity-filters">
          <label className="text-sm">
            {t.filterFrom}
            <input type="date" className="portal-input block" value={draft.fromDate} onChange={set("fromDate")} />
          </label>
          <label className="text-sm">
            {t.filterTo}
            <input type="date" className="portal-input block" value={draft.toDate} onChange={set("toDate")} />
          </label>
          <label className="text-sm">
            {t.filterEmployee}
            <select className="portal-input block" value={draft.employeeId} onChange={set("employeeId")}>
              <option value="">{t.filterAll}</option>
              {(options?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.displayName}
                  {roleText(t, e.role) ? ` (${roleText(t, e.role)})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t.filterStation}
            <select className="portal-input block" value={draft.deviceId} onChange={set("deviceId")}>
              <option value="">{t.filterAll}</option>
              {(options?.stations ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.stationCode ? `${s.name} · ${s.stationCode}` : s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t.filterEventType}
            <select className="portal-input block" value={draft.eventType} onChange={set("eventType")}>
              <option value="">{t.filterAll}</option>
              {SECURITY_EVENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {eventLabel(t, type)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="portal-channel-btn-primary" disabled={!rangeValid}>
            {t.apply}
          </button>
          <button type="button" className="portal-channel-btn-secondary" onClick={reset}>
            {t.reset}
          </button>
          {!rangeValid ? (
            <p className="portal-employee-hint" role="alert">
              {t.errorFilter}
            </p>
          ) : null}
        </form>
      ) : null}

      {loading ? (
        <div className="portal-channel-state" aria-busy="true">
          {t.loading}
        </div>
      ) : error ? (
        <div className="portal-channel-alert" role="alert">
          <p>{t[error]}</p>
          {!blockedAccess ? (
            <button type="button" className="portal-channel-link-btn" onClick={() => setReloadTick((n) => n + 1)}>
              {t.retry}
            </button>
          ) : null}
        </div>
      ) : items.length === 0 ? (
        <div className="portal-channel-empty">
          <p>{t.empty}</p>
        </div>
      ) : (
        <div className="portal-table-wrapper">
          <table className="portal-table" data-testid="security-activity-table">
            <thead>
              <tr>
                <th>{t.colTime}</th>
                <th>{t.colEmployee}</th>
                <th>{t.colStation}</th>
                <th>{t.colEvent}</th>
                <th>{t.colResult}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const role = roleText(t, item.employee?.role);
                return (
                  <tr key={item.id}>
                    <td data-label={t.colTime}>
                      <time dateTime={item.occurredAt}>
                        <bdi>{formatSecurityTime(item.occurredAt, localeTag)}</bdi>
                      </time>
                    </td>
                    <td data-label={t.colEmployee}>
                      <bdi>{employeeText(t, item)}</bdi>
                      {role ? <span className="portal-employee-muted"> · {role}</span> : null}
                    </td>
                    <td data-label={t.colStation}>
                      <bdi>{stationText(t, item)}</bdi>
                    </td>
                    <td data-label={t.colEvent}>{eventLabel(t, item.eventType)}</td>
                    <td data-label={t.colResult}>
                      <span className={portalLicenseStatusBadge(resultBadgeStatus(item.result), isLight)}>
                        {resultLabel(t, item.result)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && pagination && pagination.totalPages > 1 ? (
        <div className="mt-4">
          <PortalPagination
            pagination={pagination}
            onPageChange={(page) => setQuery((q) => ({ ...q, page }))}
            labels={{
              previous: t.paginationPrevious,
              next: t.paginationNext,
              pageOf: t.paginationPageOf,
              showing: t.paginationShowing,
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
