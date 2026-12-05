import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ language: "en", data: null as unknown }));

vi.mock("../lib/LanguageContext", () => ({ useLanguage: () => ({ language: state.language }) }));
vi.mock("../lib/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../lib/employees/usePortalEmployees", () => ({ usePortalEmployees: () => state.data }));

import PortalEmployeesPage from "./PortalEmployeesPage";
import {
  EmployeeDevicesDialog,
  EmployeeFormDialog,
  EmployeePinDialog,
} from "../components/employees/EmployeeDialogs";
import { PortalEmployeeApiError } from "../lib/employees/portalEmployeeApi";
import { portalAr, portalDe, portalEn, portalFr } from "../lib/translations/portal";
import type { PortalDeviceManagementDevice } from "../lib/devices/portalDeviceApi";

const reload = vi.fn(async () => {});
function data(overrides: Record<string, unknown>) {
  return {
    employees: [],
    devices: [],
    assignments: {},
    loading: false,
    refreshing: false,
    error: null,
    devicesError: null,
    reload,
    ...overrides,
  };
}
const render = () => renderToStaticMarkup(<PortalEmployeesPage />);

function device(id: string, lifecycleStatus: string): PortalDeviceManagementDevice {
  return {
    id,
    name: `Till ${id}`,
    type: "pos",
    lifecycleStatus,
    connectivityStatus: "online",
    licenseId: "lic",
    pendingLicenseId: null,
    licensePlan: "pro",
    fingerprintMasked: null,
    appVersion: null,
    createdAt: "t",
    approvedAt: null,
    blockedAt: null,
    rejectedAt: null,
    releasedAt: null,
    allowedActions: [],
  };
}

beforeEach(() => {
  state.language = "en";
});

describe("EMP.PORTAL.1b Employees page states", () => {
  it("loading", () => {
    state.data = data({ loading: true });
    expect(render()).toContain(portalEn.employees.loading);
  });

  it("empty with a create call-to-action", () => {
    state.data = data({});
    const out = render();
    expect(out).toContain(portalEn.employees.empty);
    expect(out).toContain(portalEn.employees.emptyCta);
    expect(out).not.toContain(portalEn.employees.pinPolicyNotice);
  });

  it("owner-only, unassigned owner and unavailable errors hide management actions", () => {
    state.data = data({ error: new PortalEmployeeApiError({ message: "x", code: "NOT_ORG_OWNER", httpStatus: 403 }) });
    let out = render();
    expect(out).toContain(portalEn.employees.errorOwnerOnly);
    expect(out).not.toContain(portalEn.employees.add);

    state.data = data({ error: new PortalEmployeeApiError({ message: "x", code: "OWNER_UNASSIGNED", httpStatus: 403 }) });
    expect(render()).toContain(portalEn.employees.errorOwnerUnassigned);

    state.data = data({ error: new PortalEmployeeApiError({ message: "x", code: "OWNERSHIP_UNAVAILABLE", httpStatus: 503 }) });
    out = render();
    expect(out).toContain(portalEn.employees.errorUnavailable);
    expect(out).toContain(portalEn.employees.retry);
  });

  it("lists employees with role, status, PIN state and assigned devices — never a PIN", () => {
    state.data = data({
      employees: [
        {
          id: "e1",
          displayName: "Ada",
          role: "MANAGER",
          status: "active",
          createdAt: "t",
          updatedAt: "t",
          deactivatedAt: null,
          credential: { hasPin: true, rotatedAt: null, revokedAt: null },
          pinHash: "$2b$12$shouldNeverRender",
        },
        {
          id: "e2",
          displayName: "Bo",
          role: "CASHIER",
          status: "inactive",
          createdAt: "t",
          updatedAt: "t",
          deactivatedAt: "t",
          credential: { hasPin: false, rotatedAt: null, revokedAt: null },
        },
      ],
      devices: [device("d1", "active")],
      assignments: { e1: [{ id: "a", employeeId: "e1", deviceId: "d1", assignedAt: "t" }], e2: [] },
    });
    const out = render();
    expect(out).toContain("Ada");
    expect(out).toContain(portalEn.employees.roleManager);
    expect(out).toContain(portalEn.employees.statusInactive);
    expect(out).toContain(portalEn.employees.pinSet);
    expect(out).toContain(portalEn.employees.pinMissing);
    expect(out).toContain("Till d1");
    expect(out).toContain(portalEn.employees.devicesNone);
    expect(out).toContain(portalEn.employees.actionReactivate);
    expect(out).toContain(portalEn.employees.pinPolicyNotice);
    expect(out).not.toContain("shouldNeverRender");
    expect(out).not.toContain("$2b$");
  });

  it("renders in Arabic", () => {
    state.language = "ar";
    state.data = data({});
    expect(render()).toContain(portalAr.employees.title);
  });
});

describe("EMP.PORTAL.1b dialogs", () => {
  const t = portalEn.employees;
  const noop = () => {};

  it("create dialog has write-only numeric PIN fields; edit dialog has none", () => {
    const create = renderToStaticMarkup(
      <EmployeeFormDialog mode="create" t={t} isLight busy={false} serverError={null} onCancel={noop} onSubmit={noop} />,
    );
    expect(create.match(/type="password"/g)).toHaveLength(2);
    expect(create).toMatch(/autocomplete="new-password"/i);
    expect(create).toMatch(/inputmode="numeric"/i);
    // EMP.PIN.1 — exactly 4 digits.
    expect(create.match(/maxLength="4"/gi)).toHaveLength(2);
    expect(create).toContain(t.pinHint);
    expect(create).toContain('value=""');
    for (const role of [t.roleCashier, t.roleManager, t.roleAdmin]) expect(create).toContain(role);

    const edit = renderToStaticMarkup(
      <EmployeeFormDialog
        mode="edit"
        t={t}
        isLight
        initial={{ displayName: "Ada", role: "ADMIN" }}
        busy={false}
        serverError={null}
        onCancel={noop}
        onSubmit={noop}
      />,
    );
    expect(edit).not.toContain('type="password"');
    expect(edit).toContain(t.adminHint);
  });

  it("PIN reset dialog shows no existing PIN and isolates the name", () => {
    const out = renderToStaticMarkup(
      <EmployeePinDialog t={t} isLight employeeName="أحمد" busy={false} serverError={null} onCancel={noop} onSubmit={noop} />,
    );
    expect(out.match(/type="password"/g)).toHaveLength(2);
    expect(out).toContain("⁨أحمد⁩");
  });

  it("devices dialog: only active licensed devices can be newly assigned; assigned ones can be removed", () => {
    const out = renderToStaticMarkup(
      <EmployeeDevicesDialog
        t={t}
        isLight
        employeeName="Ada"
        employeeActive
        devices={[device("d1", "active"), device("d2", "blocked"), device("d3", "pending_approval")]}
        assignedDeviceIds={["d2"]}
        busy={false}
        serverError={null}
        onCancel={noop}
        onSubmit={noop}
      />,
    );
    expect(out).toContain("Till d1");
    expect(out).toContain("Till d2");
    expect(out).not.toContain("Till d3");
    const boxes = out.match(/<input type="checkbox"[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => !b.includes("disabled"))).toBe(true);
    expect(out).toContain(t.deviceNotAssignableHint);
  });
});

describe("EMP.PORTAL.1b navigation and translations", () => {
  it("navigation labels in EN/DE/FR/AR", () => {
    expect(portalEn.layout.navEmployees).toBe("Employees");
    expect(portalDe.layout.navEmployees).toBe("Mitarbeiter");
    expect(portalFr.layout.navEmployees).toBe("Employés");
    expect(portalAr.layout.navEmployees).toBe("الموظفون");
  });

  it("every employees key is translated; Arabic is Arabic", () => {
    const keys = Object.keys(portalEn.employees);
    expect(keys.length).toBeGreaterThan(80);
    for (const t of [portalDe, portalFr, portalAr]) {
      expect(Object.keys(t.employees).sort()).toEqual([...keys].sort());
      for (const k of keys) expect((t.employees as unknown as Record<string, unknown>)[k], k).toBeTruthy();
    }
    for (const k of keys) {
      const v = (portalAr.employees as Record<string, unknown>)[k];
      if (typeof v !== "string") continue; // nested maps (permissionLabels) are checked in EMP.PORTAL.2 tests
      expect(v, k).toMatch(/[؀-ۿ]/);
    }
  });
});
