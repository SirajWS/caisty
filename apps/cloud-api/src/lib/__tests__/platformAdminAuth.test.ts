import { describe, expect, it } from "vitest";

import {
  isPlatformAdminRoute,
  isPublicUnauthenticatedRoute,
} from "../platformAdminAuth.js";

describe("platform admin route classification", () => {
  it("keeps Portal, POS and billing webhooks public", () => {
    expect(isPublicUnauthenticatedRoute("/portal/login", "POST", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/portal/invoices/inv/html", "GET", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/portal/products", "GET", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/devices/bind", "POST", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/devices/heartbeat", "POST", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/licenses/verify", "POST", "production")).toBe(
      true,
    );
    expect(isPublicUnauthenticatedRoute("/pos/catalog", "GET", "production")).toBe(
      true,
    );
    expect(
      isPublicUnauthenticatedRoute("/pos/catalog/products", "POST", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/public/catalog-media/abc", "GET", "production"),
    ).toBe(true);
    expect(isPublicUnauthenticatedRoute("/pos/sync/batch", "POST", "production")).toBe(
      true,
    );
    expect(
      isPublicUnauthenticatedRoute(
        "/pos/receipts/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/refundable",
        "GET",
        "production",
      ),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute(
        "/pos/receipts/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/refunds",
        "POST",
        "production",
      ),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/receipts/identity", "POST", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/receipts/history", "GET", "production"),
    ).toBe(true);
    // Same allowlist as other /pos/receipts/* device-auth routes (JWT bypass; device auth still required).
    expect(
      isPublicUnauthenticatedRoute("/pos/receipts/history", "POST", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute(
        "/pos/corrections/e5854ff7-439a-4284-883f-675cc70ed620",
        "GET",
        "production",
      ),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/daily", "GET", "production"),
    ).toBe(true);
    // RECEIPT.PRESENTATION.CLOUD.1 — JWT bypass only; the routes require device auth.
    expect(isPublicUnauthenticatedRoute("/pos/receipt-assets/check", "POST", "production")).toBe(true);
    expect(isPublicUnauthenticatedRoute("/pos/receipt-assets", "POST", "production")).toBe(true);
    expect(isPublicUnauthenticatedRoute(`/pos/receipt-assets/${"a".repeat(64)}`, "GET", "production")).toBe(true);
    expect(isPublicUnauthenticatedRoute("/pos/receipt-assets", "GET", "production")).toBe(false);
    expect(isPublicUnauthenticatedRoute(`/pos/receipt-assets/${"a".repeat(64)}`, "DELETE", "production")).toBe(false);
    // RECEIPT.BRANDING.CLOUD.1: POS reads only; writes are Portal (owner) routes.
    expect(isPublicUnauthenticatedRoute("/pos/receipt-branding", "GET", "production")).toBe(true);
    expect(isPublicUnauthenticatedRoute("/pos/receipt-branding", "PUT", "production")).toBe(false);
    expect(isPublicUnauthenticatedRoute("/pos/receipt-branding", "POST", "production")).toBe(false);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/daily", "POST", "production"),
    ).toBe(false);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/summary", "GET", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/summary", "POST", "production"),
    ).toBe(false);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/summary", "GET", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/reports/summary", "POST", "production"),
    ).toBe(false);
    expect(
      isPublicUnauthenticatedRoute("/pos/employees/login", "POST", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/employees/directory", "GET", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/employees/session", "GET", "production"),
    ).toBe(true);
    expect(
      isPublicUnauthenticatedRoute("/pos/employees/logout", "POST", "production"),
    ).toBe(true);
    // EMP.1f.FIX.1: only the exact employee-management paths and methods.
    for (const [url, method] of [
      ["/pos/employees/manage", "GET"],
      ["/pos/employees/manage", "POST"],
      ["/pos/employees/manage/emp-1", "GET"],
      ["/pos/employees/manage/emp-1", "PATCH"],
      ["/pos/employees/manage/emp-1/deactivate", "POST"],
      ["/pos/employees/manage/emp-1/reactivate", "POST"],
      ["/pos/employees/manage/emp-1/reset-pin", "POST"],
      ["/pos/employees/manage/emp-1/permissions", "PUT"],
      ["/pos/employees/roles", "GET"],
    ]) {
      expect(isPublicUnauthenticatedRoute(url, method, "production"), `${method} ${url}`).toBe(true);
    }
    for (const [url, method] of [
      ["/pos/employees/manage", "DELETE"],
      ["/pos/employees/manage/emp-1", "DELETE"],
      ["/pos/employees/manage/emp-1/devices", "POST"],
      ["/pos/employees/manage/emp-1/permissions", "POST"],
      ["/pos/employees/manage/emp-1/reset-pin/x", "POST"],
      ["/pos/employees/manage-x", "GET"],
      ["/pos/employees/roles", "POST"],
      ["/pos/employees/roles", "PUT"],
      ["/pos/employees/roles/ADMIN", "GET"],
      ["/pos/employees", "GET"],
      ["/employees", "GET"],
    ]) {
      expect(isPublicUnauthenticatedRoute(url, method, "production"), `${method} ${url}`).toBe(false);
    }
    expect(
      isPublicUnauthenticatedRoute(
        "/pos/corrections/e5854ff7-439a-4284-883f-675cc70ed620",
        "POST",
        "production",
      ),
    ).toBe(false);
    expect(isPublicUnauthenticatedRoute("/webhooks/stripe", "POST", "production")).toBe(
      true,
    );
    expect(
      isPublicUnauthenticatedRoute("/invoices/abc/html", "GET", "production"),
    ).toBe(false);
  });

  it("marks platform-wide admin APIs for Super-Admin only", () => {
    expect(isPlatformAdminRoute("/customers", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/customers/x/status", "PATCH")).toBe(true);
    expect(isPlatformAdminRoute("/customers/x", "DELETE")).toBe(true);
    expect(isPlatformAdminRoute("/devices", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/licenses", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/licenses/l1/revoke", "POST")).toBe(true);
    expect(isPlatformAdminRoute("/licenses/l1", "DELETE")).toBe(true);
    expect(isPlatformAdminRoute("/licenses/portal", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/subscriptions", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/invoices/abc/html", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/payments", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/webhooks", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/admin/analytics/overview", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/admin/notifications", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/admin/fiscal/overview", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/admin/devices/d1", "DELETE")).toBe(true);
    expect(isPlatformAdminRoute("/admin/devices/d1/archive", "POST")).toBe(true);
    expect(isPlatformAdminRoute("/admin/devices/d1/unarchive", "POST")).toBe(true);
    expect(isPlatformAdminRoute("/devices", "GET")).toBe(true);
    expect(isPlatformAdminRoute("/admin/receipts", "GET")).toBe(true);
  });

  it("does not treat POS or Portal routes as platform admin", () => {
    expect(isPlatformAdminRoute("/devices/bind", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/devices/heartbeat", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/licenses/verify", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/portal/invoices/abc/html", "GET")).toBe(false);
    expect(isPlatformAdminRoute("/portal/receipts", "GET")).toBe(false);
    expect(isPlatformAdminRoute("/portal/products", "GET")).toBe(false);
    expect(isPlatformAdminRoute("/portal/product-categories", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/webhooks/stripe", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/admin/auth/login", "POST")).toBe(false);
    expect(isPlatformAdminRoute("/admin/auth/me", "GET")).toBe(false);
  });
});
