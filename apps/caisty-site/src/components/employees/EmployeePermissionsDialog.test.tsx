import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  getStoredPortalToken: vi.fn(() => "portal-jwt"),
  clearPortalToken: vi.fn(),
}));
vi.mock("../../lib/portalApi", () => auth);

import { EmployeePermissionsDialog } from "./EmployeeDialogs";
import {
  effectivePermission,
  employeeErrorKey,
  overridesFromChoices,
  permissionChoicesFrom,
} from "../../lib/employees/employeePortalState";
import {
  getPortalEmployeePermissions,
  PortalEmployeeApiError,
  setPortalEmployeePermissions,
  type PortalEmployeePermission,
} from "../../lib/employees/portalEmployeeApi";
import { portalAr, portalDe, portalEn, portalFr } from "../../lib/translations/portal";

const ALL = [
  "sales.create", "receipts.read", "receipts.reprint", "reports.daily.read", "reports.organization.read",
  "orders.cancel_unpaid", "refunds.partial", "refunds.full", "products.manage", "inventory.manage",
  "shifts.manage", "employees.manage", "permissions.manage", "terminal.manage", "cloud.manage", "system.manage",
];
const OVERRIDABLE = new Set([
  "orders.cancel_unpaid", "refunds.partial", "refunds.full", "reports.daily.read",
  "receipts.reprint", "products.manage", "inventory.manage", "shifts.manage",
]);
const CASHIER = new Set(["sales.create", "receipts.read", "receipts.reprint", "reports.daily.read"]);

/** A CASHIER with refunds.partial allowed and receipts.reprint denied. */
const cashier: PortalEmployeePermission[] = ALL.map((permission) => {
  const override = permission === "refunds.partial" ? "allow" : permission === "receipts.reprint" ? "deny" : null;
  const roleDefault = CASHIER.has(permission);
  return {
    permission,
    roleDefault,
    override,
    effective: override === "allow" ? true : override === "deny" ? false : roleDefault,
    overridable: OVERRIDABLE.has(permission),
  };
});

const noop = () => {};
const dialog = (overrides: Partial<Parameters<typeof EmployeePermissionsDialog>[0]> = {}) =>
  renderToStaticMarkup(
    <EmployeePermissionsDialog
      t={portalEn.employees}
      isLight
      employeeName="Abir"
      roleText="Cashier"
      employeeActive
      permissions={cashier}
      loadError={null}
      busy={false}
      serverError={null}
      onCancel={noop}
      onSave={noop}
      onReset={noop}
      {...overrides}
    />,
  );

const section = (html: string, testId: string) => {
  const start = html.indexOf(`data-testid="${testId}"`);
  return html.slice(start, html.indexOf("</ul>", start));
};

afterEach(() => vi.unstubAllGlobals());

describe("EMP.PORTAL.2 permission state helpers", () => {
  it("maps adjustable permissions to role default / allow / deny and back to overrides", () => {
    const choices = permissionChoicesFrom(cashier);
    expect(Object.keys(choices).sort()).toEqual([...OVERRIDABLE].sort());
    expect(choices["refunds.partial"]).toBe("allow");
    expect(choices["receipts.reprint"]).toBe("deny");
    expect(choices["refunds.full"]).toBe("default");
    expect(overridesFromChoices({ ...choices, "shifts.manage": "deny" })).toEqual([
      { permission: "receipts.reprint", effect: "deny" },
      { permission: "refunds.partial", effect: "allow" },
      { permission: "shifts.manage", effect: "deny" },
    ]);
    expect(overridesFromChoices(Object.fromEntries([...OVERRIDABLE].map((p) => [p, "default"])))).toEqual([]);
  });

  it("previews the effective state; inactive employees have none", () => {
    const refundsFull = cashier.find((p) => p.permission === "refunds.full")!;
    const reprint = cashier.find((p) => p.permission === "receipts.reprint")!;
    const admin = cashier.find((p) => p.permission === "employees.manage")!;
    expect(effectivePermission(refundsFull, "allow", true)).toBe(true);
    expect(effectivePermission(refundsFull, "default", true)).toBe(false);
    expect(effectivePermission(reprint, "default", true)).toBe(true);
    expect(effectivePermission(admin, undefined, true)).toBe(false);
    expect(effectivePermission(reprint, "allow", false)).toBe(false);
  });

  it("maps permission API errors to translated messages", () => {
    const err = (code: string, httpStatus: number) => new PortalEmployeeApiError({ message: "x", code, httpStatus });
    expect(employeeErrorKey(err("DUPLICATE_PERMISSION", 400))).toBe("errorPermissionsInvalid");
    expect(employeeErrorKey(err("NOT_OVERRIDABLE", 403))).toBe("errorPermissionNotAllowed");
    expect(employeeErrorKey(err("PRIVILEGE_ESCALATION", 403))).toBe("errorPermissionNotAllowed");
    expect(employeeErrorKey(err("EMPLOYEE_NOT_FOUND", 404))).toBe("errorNotFound");
  });
});

describe("EMP.PORTAL.2 permission API client", () => {
  it("loads the Cloud description and replaces overrides without an orgId", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, permissions: cashier }),
    }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    expect(await getPortalEmployeePermissions("e 1")).toHaveLength(16);
    await setPortalEmployeePermissions("e1", [{ permission: "refunds.full", effect: "deny" }]);
    const [getUrl, getInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [putUrl, putInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(getUrl).toMatch(/\/portal\/employees\/e%201$/);
    expect(getInit.method).toBe("GET");
    expect(putUrl).toMatch(/\/portal\/employees\/e1\/permissions$/);
    expect(putInit.method).toBe("PUT");
    expect(JSON.parse(String(putInit.body))).toEqual({ overrides: [{ permission: "refunds.full", effect: "deny" }] });
  });

  it("surfaces Cloud error codes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, code: "DUPLICATE_PERMISSION", message: "dup" }),
    }) as Response));
    await expect(setPortalEmployeePermissions("e1", [])).rejects.toMatchObject({ code: "DUPLICATE_PERMISSION", httpStatus: 400 });
  });
});

describe("EMP.PORTAL.2 permissions dialog", () => {
  it("offers three explicit states for each of the eight adjustable permissions", () => {
    const html = dialog();
    const adjustable = section(html, "permissions-adjustable");
    expect(adjustable.match(/role="radiogroup"/g)).toHaveLength(8);
    expect(adjustable.match(/type="radio"/g)).toHaveLength(24);
    for (const label of [portalEn.employees.permissionStateDefault, portalEn.employees.permissionStateAllow, portalEn.employees.permissionStateDeny]) {
      expect(adjustable).toContain(label);
    }
    // Stored overrides are preselected.
    const checked = (adjustable.match(/<input[^>]*>/g) ?? []).filter((i) => i.includes('checked=""'));
    expect(checked).toHaveLength(8);
    expect(checked.filter((i) => i.includes('value="allow"'))).toHaveLength(1);
    expect(checked.filter((i) => i.includes('value="deny"'))).toHaveLength(1);
  });

  it("shows role defaults and effective permissions", () => {
    const html = dialog();
    expect(html).toContain(portalEn.employees.permissionRoleDefaultAllowed);
    expect(html).toContain(portalEn.employees.permissionRoleDefaultDenied);
    const row = (perm: string) => {
      const label = portalEn.employees.permissionLabels[perm as keyof typeof portalEn.employees.permissionLabels];
      const at = html.indexOf(label);
      return html.slice(at, html.indexOf("</li>", at));
    };
    expect(row("refunds.partial")).toContain('data-effective="allowed"');
    expect(row("receipts.reprint")).toContain('data-effective="denied"');
    expect(row("sales.create")).toContain('data-effective="allowed"');
  });

  it("keeps administrative permissions read-only", () => {
    const fixed = section(dialog(), "permissions-fixed");
    expect(fixed.match(/<li/g)).toHaveLength(8);
    expect(fixed).not.toContain("<input");
    expect(fixed).toContain(portalEn.employees.permissionLabels["employees.manage"]);
  });

  it("enables Reset only when overrides are stored; loading and errors are shown", () => {
    expect(dialog()).not.toMatch(/data-testid="permissions-reset"[^>]*disabled/);
    const noOverrides = cashier.map((p) => ({ ...p, override: null }));
    expect(dialog({ permissions: noOverrides })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="permissions-reset"|data-testid="permissions-reset"[^>]*disabled=""/);
    const loading = dialog({ permissions: null });
    expect(loading).toContain(portalEn.employees.permissionsLoading);
    expect(loading).not.toContain('role="radiogroup"');
    expect(dialog({ permissions: null, loadError: portalEn.employees.errorNetwork })).toContain(portalEn.employees.errorNetwork);
  });

  it("explains that inactive employees have no effective permissions", () => {
    const html = dialog({ employeeActive: false });
    expect(html).toContain(portalEn.employees.permissionsInactiveHint);
    expect(html).not.toContain('data-effective="allowed"');
  });

  it("renders in DE, FR and AR with every permission label translated", () => {
    for (const t of [portalDe, portalFr, portalAr]) {
      const html = dialog({ t: t.employees });
      expect(html).toContain(t.employees.permissionsReset);
      expect(Object.keys(t.employees.permissionLabels).sort()).toEqual([...ALL].sort());
      for (const p of ALL) expect(html).toContain(t.employees.permissionLabels[p as keyof typeof t.employees.permissionLabels]);
    }
    for (const label of Object.values(portalAr.employees.permissionLabels)) expect(label).toMatch(/[؀-ۿ]/);
  });
});

describe("EMP.PORTAL.2 acceptance UI fixes", () => {
  it("uses the wide permissions dialog and themes it (dark tokens, no light-only shell)", () => {
    const dark = dialog({ isLight: false });
    expect(dark).toMatch(/class="portal-product-dialog portal-employee-dialog is-dark portal-employee-perm-dialog"/);
    expect(dialog()).toMatch(/class="portal-product-dialog portal-employee-dialog is-light portal-employee-perm-dialog"/);
  });

  it("names shift management correctly in French", () => {
    expect(portalFr.employees.permissionLabels["shifts.manage"]).toBe("Gérer les sessions de caisse");
    expect(dialog({ t: portalFr.employees })).not.toContain("Gérer les services");
  });

  it("styles the permissions dialog for desktop width, aligned rows, dark scrollbars and mobile", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.portal-employee-dialog\.portal-employee-perm-dialog \{\s*width: min\(860px, 100%\);/);
    expect(css).toMatch(/\.portal-employee-dialog\.is-dark \{\s*color-scheme: dark;/);
    expect(css).toMatch(/\.portal-employee-perm-row \{\s*grid-column: 1 \/ -1;\s*display: grid;\s*grid-template-columns: subgrid;/);
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.portal-employee-perm-list \{/);
    expect(css).toMatch(/\.devices-release-dialog\.is-dark \{\s*color-scheme: dark;/);
  });
});
