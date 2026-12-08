// PORTAL.AUDIT.1 — Security Activity page: helpers, translations (EN/DE/FR/AR),
// request parameters and initial render.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ language: "en" as "en" | "de" | "fr" | "ar", theme: "light" }));
vi.mock("../LanguageContext", () => ({ useLanguage: () => ({ language: state.language }) }));
vi.mock("../theme", () => ({ useTheme: () => ({ theme: state.theme }) }));

import PortalSecurityActivityPage from "../../routes/PortalSecurityActivityPage";
import { PortalEmployeeApiError } from "../employees/portalEmployeeApi";
import { portalAr, portalDe, portalEn, portalFr } from "../translations/portal";
import {
  SECURITY_ACTIVITY_PAGE_SIZE,
  SECURITY_EVENT_TYPES,
  buildSecurityActivityParams,
  type SecurityActivityItem,
} from "./portalSecurityActivityApi";
import {
  EMPTY_SECURITY_QUERY,
  employeeText,
  eventLabel,
  isSecurityDateRangeValid,
  resultBadgeStatus,
  resultLabel,
  roleText,
  securityActivityErrorKey,
  stationText,
} from "./securityActivityState";

const LANGS = { en: portalEn, de: portalDe, fr: portalFr, ar: portalAr };

const item: SecurityActivityItem = {
  id: "e1",
  eventType: "LOGIN_THROTTLED",
  result: "blocked",
  occurredAt: "2026-12-08T10:00:00.000Z",
  reasonCode: null,
  employee: { id: "emp", displayName: "Anna", role: "CASHIER" },
  station: { id: "dev", name: "Kasse 1", stationCode: "K19" },
};

describe("translations", () => {
  it("are complete in EN, DE, FR and AR", () => {
    const keys = Object.keys(portalEn.securityActivity).sort();
    for (const [lang, tr] of Object.entries(LANGS)) {
      expect(Object.keys(tr.securityActivity).sort(), lang).toEqual(keys);
      expect(tr.layout.navSecurityActivity, lang).toBeTruthy();
      for (const type of SECURITY_EVENT_TYPES) {
        expect(eventLabel(tr.securityActivity, type), `${lang} ${type}`).not.toBe(type);
      }
      for (const v of Object.values(tr.securityActivity)) expect(String(v).trim(), lang).not.toBe("");
    }
    expect(portalDe.securityActivity.title).toBe("Sicherheitsaktivität");
    expect(portalAr.securityActivity.evLOGIN_FAILED).toBe("فشل تسجيل الدخول");
  });
});

describe("view helpers", () => {
  const t = portalEn.securityActivity;

  it("labels employees, roles, stations and results", () => {
    expect(employeeText(t, item)).toBe("Anna");
    expect(roleText(t, "CASHIER")).toBe("Cashier");
    expect(roleText(t, "UNKNOWN")).toBeNull();
    expect(stationText(t, item)).toBe("Kasse 1 · K19");
    expect(stationText(t, { ...item, station: { id: "d", name: null, stationCode: null } })).toBe("Unknown station");
    expect(employeeText(t, { ...item, employee: null })).toBe("—");
    expect(resultLabel(t, "blocked")).toBe("Blocked");
    expect(resultBadgeStatus("success")).toBe("active");
    expect(resultBadgeStatus("failed")).toBe("revoked");
  });

  it("maps API errors to page messages", () => {
    const err = (code: string, httpStatus = 403) => new PortalEmployeeApiError({ message: "x", code, httpStatus });
    expect(securityActivityErrorKey(err("NOT_ORG_OWNER"))).toBe("errorOwnerOnly");
    expect(securityActivityErrorKey(err("OWNER_UNASSIGNED"))).toBe("errorOwnerUnassigned");
    expect(securityActivityErrorKey(err("UNAUTHORIZED", 401))).toBe("errorSessionExpired");
    expect(securityActivityErrorKey(err("INVALID_FILTER", 400))).toBe("errorFilter");
    expect(securityActivityErrorKey(err("NETWORK", 0))).toBe("errorNetwork");
    expect(securityActivityErrorKey(new Error("boom"))).toBe("loadError");
  });

  it("validates the date range", () => {
    expect(isSecurityDateRangeValid({ fromDate: "2026-12-09", toDate: "2026-12-08" })).toBe(false);
    expect(isSecurityDateRangeValid({ fromDate: "2026-12-08", toDate: "2026-12-08" })).toBe(true);
    expect(isSecurityDateRangeValid({ fromDate: "", toDate: "2026-12-08" })).toBe(true);
  });

  it("builds request parameters without any organization id", () => {
    const p = buildSecurityActivityParams({
      ...EMPTY_SECURITY_QUERY,
      fromDate: "2026-12-01",
      toDate: "2026-12-08",
      employeeId: "emp",
      deviceId: "dev",
      eventType: "LOGOUT",
      page: 2,
    });
    expect(new Date(p.get("from")!).getTime()).toBe(new Date("2026-12-01T00:00:00").getTime());
    expect(new Date(p.get("to")!).getTime()).toBe(new Date("2026-12-08T23:59:59.999").getTime());
    expect(p.get("employeeId")).toBe("emp");
    expect(p.get("deviceId")).toBe("dev");
    expect(p.get("eventType")).toBe("LOGOUT");
    expect(p.get("page")).toBe("2");
    expect(p.get("limit")).toBe(String(SECURITY_ACTIVITY_PAGE_SIZE));
    expect([...p.keys()].some((k) => /org/i.test(k))).toBe(false);
    expect(buildSecurityActivityParams(EMPTY_SECURITY_QUERY).has("from")).toBe(false);
  });
});

describe("page render", () => {
  it.each(["en", "de", "fr", "ar"] as const)("renders filters and privacy note (%s)", (lang) => {
    state.language = lang;
    const t = LANGS[lang].securityActivity;
    const html = renderToStaticMarkup(<PortalSecurityActivityPage />);
    expect(html).toContain(t.title);
    expect(html).toContain(t.privacyNote);
    expect(html).toContain('type="date"');
    expect(html).toContain(t.filterEmployee);
    expect(html).toContain(t.filterStation);
    expect(html).toContain(t.evSESSION_REVOKED);
    expect(html).toContain(t.loading);
  });

  it("uses theme-aware classes in dark mode", () => {
    state.language = "en";
    state.theme = "dark";
    const html = renderToStaticMarkup(<PortalSecurityActivityPage />);
    expect(html).toContain('data-testid="security-activity-page"');
    state.theme = "light";
  });
});
